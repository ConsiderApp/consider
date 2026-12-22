import { ERROR_CODES, type BacklinkItemDto, type IssueStatus } from '@consider/shared';
import { and, desc, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { documents, entityLinks, issues, users, workspaceMembers, workspaces } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import {
    hasAtLeastAccess,
    loadWorkspaceDocumentAccess
} from '../services/document-permissions.js';

export const linksSearchRoutes = new Hono<{ Variables: AuthContextVariables }>();

linksSearchRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

// 역링크(Backlinks) 조회: 특정 문서/이슈를 임베드·멘션한 모든 출처 반환
linksSearchRoutes.get('/links/:type/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const targetType = c.req.param('type');
    const targetId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const perms = c.get('workspacePermissions')!;

    if (targetType !== 'doc' && targetType !== 'issue') {
        throw new AppError(400, ERROR_CODES.VALIDATION);
    }

    if (targetType === 'doc' && !perms.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    if (targetType === 'issue' && !perms.issueView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const acl = await loadWorkspaceDocumentAccess(workspaceId, user.id, role);
    if (targetType === 'doc' && !hasAtLeastAccess(acl.getAccess(targetId), 'view')) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const linkRows = await db
        .select()
        .from(entityLinks)
        .where(
            and(
                eq(entityLinks.workspaceId, workspaceId),
                eq(entityLinks.targetType, targetType),
                eq(entityLinks.targetId, targetId)
            )
        );

    if (linkRows.length === 0) {
        return c.json({ data: [] });
    }

    const docIds = linkRows.filter((l) => l.sourceType === 'doc').map((l) => l.sourceId);
    const issueIds = linkRows.filter((l) => l.sourceType === 'issue').map((l) => l.sourceId);

    const [[ws], docRows, issueRows] = await Promise.all([
        db
            .select({ issuePrefix: workspaces.issuePrefix })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .limit(1),
        docIds.length > 0
            ? db
                  .select({ id: documents.id, title: documents.title })
                  .from(documents)
                  .where(
                      and(
                          eq(documents.workspaceId, workspaceId),
                          inArray(documents.id, docIds),
                          isNull(documents.deletedAt)
                      )
                  )
            : Promise.resolve([]),
        issueIds.length > 0
            ? db
                  .select({ id: issues.id, number: issues.number, title: issues.title })
                  .from(issues)
                  .where(and(eq(issues.workspaceId, workspaceId), inArray(issues.id, issueIds)))
            : Promise.resolve([])
    ]);

    const prefix = ws?.issuePrefix ?? 'CON';
    const docMap = new Map(docRows.map((d) => [d.id, d]));
    const issueMap = new Map(issueRows.map((i) => [i.id, i]));

    const backlinks: BacklinkItemDto[] = [];
    for (const link of linkRows) {
        if (link.sourceType === 'doc') {
            const doc = docMap.get(link.sourceId);
            if (doc && perms.docView && hasAtLeastAccess(acl.getAccess(doc.id), 'view')) {
                backlinks.push({
                    sourceType: 'doc',
                    sourceId: doc.id,
                    title: doc.title || 'Untitled',
                    key: null,
                    linkKind: link.linkKind as BacklinkItemDto['linkKind']
                });
            }
        } else if (perms.issueView) {
            const issue = issueMap.get(link.sourceId);
            if (issue) {
                backlinks.push({
                    sourceType: 'issue',
                    sourceId: issue.id,
                    title: issue.title,
                    key: `${prefix}-${issue.number}`,
                    linkKind: link.linkKind as BacklinkItemDto['linkKind']
                });
            }
        }
    }

    return c.json({ data: backlinks });
});

// 문서 + 이슈 통합 검색 (pg_trgm GIN 인덱스 활용, Cmd+K 및 #/@ 멘션 공용)
linksSearchRoutes.get('/search', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const perms = c.get('workspacePermissions')!;
    const q = c.req.query('q')?.trim() ?? '';
    const typeFilter = c.req.query('type');

    const includeDocs = perms.docView && typeFilter !== 'issue' && typeFilter !== 'user';
    const includeIssues =
        perms.issueView && typeFilter !== 'doc' && typeFilter !== 'user' && typeFilter !== 'mention';
    const includeUsers = typeFilter === 'user' || typeFilter === 'mention';

    const [[ws], acl] = await Promise.all([
        db
            .select({ issuePrefix: workspaces.issuePrefix })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .limit(1),
        includeDocs
            ? loadWorkspaceDocumentAccess(workspaceId, user.id, role)
            : Promise.resolve(null)
    ]);
    const prefix = ws?.issuePrefix ?? 'CON';

    const like = `%${q}%`;
    const numMatch = /(\d+)$/.exec(q);

    const [docRows, issueRows, memberRows] = await Promise.all([
        !includeDocs
            ? Promise.resolve([])
            : db
                  .select({
                      id: documents.id,
                      title: documents.title,
                      updatedAt: documents.updatedAt
                  })
                  .from(documents)
                  .where(
                      q
                          ? and(
                                eq(documents.workspaceId, workspaceId),
                                isNull(documents.deletedAt),
                                or(ilike(documents.title, like), ilike(documents.searchText, like))
                            )
                          : and(eq(documents.workspaceId, workspaceId), isNull(documents.deletedAt))
                  )
                  .orderBy(desc(documents.updatedAt))
                  .limit(15),
        !includeIssues
            ? Promise.resolve([])
            : db
                  .select({
                      id: issues.id,
                      number: issues.number,
                      title: issues.title,
                      status: issues.status,
                      updatedAt: issues.updatedAt
                  })
                  .from(issues)
                  .where(
                      q
                          ? and(
                                eq(issues.workspaceId, workspaceId),
                                numMatch?.[1]
                                    ? or(
                                          ilike(issues.title, like),
                                          ilike(issues.searchText, like),
                                          eq(issues.number, Number(numMatch[1]))
                                      )
                                    : or(ilike(issues.title, like), ilike(issues.searchText, like))
                            )
                          : eq(issues.workspaceId, workspaceId)
                  )
                  .orderBy(desc(issues.updatedAt))
                  .limit(15),
        !includeUsers
            ? Promise.resolve([])
            : db
                  .select({
                      id: users.id,
                      name: users.name,
                      email: users.email,
                      joinedAt: workspaceMembers.joinedAt
                  })
                  .from(workspaceMembers)
                  .innerJoin(users, eq(workspaceMembers.userId, users.id))
                  .where(
                      q
                          ? and(
                                eq(workspaceMembers.workspaceId, workspaceId),
                                or(ilike(users.name, like), ilike(users.email, like))
                            )
                          : eq(workspaceMembers.workspaceId, workspaceId)
                  )
                  .limit(15)
    ]);

    const userHits = memberRows.map((m) => ({
        entityType: 'user' as const,
        id: m.id,
        title: m.name,
        key: m.email,
        status: null,
        updatedAt: m.joinedAt.toISOString()
    }));

    const contentHits = [
        ...issueRows.map((i) => ({
            entityType: 'issue' as const,
            id: i.id,
            title: i.title,
            key: `${prefix}-${i.number}`,
            status: i.status as IssueStatus,
            updatedAt: i.updatedAt.toISOString()
        })),
        ...docRows
            .filter((d) => !acl || hasAtLeastAccess(acl.getAccess(d.id), 'view'))
            .map((d) => ({
                entityType: 'doc' as const,
                id: d.id,
                title: d.title || 'Untitled',
                key: null,
                status: null,
                updatedAt: d.updatedAt.toISOString()
            }))
    ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const hits = [...userHits, ...contentHits];

    return c.json({ data: hits.slice(0, 25) });
});
