import {
    createDocumentSchema,
    docLiveUpdateSchema,
    docMentionSchema,
    docPresenceSchema,
    ERROR_CODES,
    extractMentionedUserIds,
    extractPlainText,
    importMarkdownSchema,
    markdownToProsemirror,
    moveDocumentSchema,
    prosemirrorToMarkdown,
    restoreDocumentVersionSchema,
    updateDocumentPermissionsSchema,
    updateDocumentSchema,
    type DocumentAccessLevel,
    type DocumentDefaultAccess,
    type MemberPermissions,
    type ProseMirrorDoc
} from '@consider/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import {
    documentPermissions,
    documentVersions,
    documents,
    notifications,
    users,
    workspaceMembers
} from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { syncEntityLinks } from '../services/doc-links.js';
import {
    hasAtLeastAccess,
    loadWorkspaceDocumentAccess,
    requireDocumentAccess
} from '../services/document-permissions.js';
import {
    computeDocumentContentHash,
    maybeRecordVersionOnSave,
    recordDocumentVersion
} from '../services/document-versions.js';
import { getCollaboratorColor, realtimeHub } from '../services/realtime.js';
import { buildContentDisposition, sanitizeFilename } from '../services/upload-security.js';

export const documentRoutes = new Hono<{ Variables: AuthContextVariables }>();

documentRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

const EMPTY_DOC: ProseMirrorDoc = {
    type: 'doc',
    content: [{ type: 'paragraph' }]
};

type DocumentRow = typeof documents.$inferSelect;
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// 문서 본문에 새로 추가된 @멤버 멘션만 추려 Inbox 알림 생성
async function insertNewMentionNotifications(
    tx: DbTx,
    workspaceId: string,
    docId: string,
    actorId: string,
    prevContent: unknown,
    nextContent: unknown
): Promise<string[]> {
    const prevSet = new Set(extractMentionedUserIds(prevContent));
    const candidates = extractMentionedUserIds(nextContent).filter(
        (uid) => uid !== actorId && !prevSet.has(uid)
    );
    if (candidates.length === 0) return [];

    const validMembers = await tx
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
            and(
                eq(workspaceMembers.workspaceId, workspaceId),
                inArray(workspaceMembers.userId, candidates)
            )
        );
    if (validMembers.length === 0) return [];

    const recipientIds = validMembers.map((m) => m.userId);
    await tx.insert(notifications).values(
        recipientIds.map((uid) => ({
            workspaceId,
            userId: uid,
            actorId,
            kind: 'mentioned',
            entityType: 'doc',
            entityId: docId
        }))
    );
    return recipientIds;
}

function applyGlobalDocCap(
    access: DocumentAccessLevel,
    perms: MemberPermissions | undefined
): DocumentAccessLevel {
    if (perms && !perms.docView) return 'none';
    if (perms && !perms.docEdit && (access === 'edit' || access === 'manage')) return 'view';
    return access;
}

function serializeDocument(
    doc: DocumentRow,
    accessMeta?: { access: DocumentAccessLevel; isRestricted: boolean }
) {
    return {
        id: doc.id,
        workspaceId: doc.workspaceId,
        parentId: doc.parentId,
        title: doc.title,
        icon: doc.icon,
        contentJson: doc.contentJson,
        position: doc.position,
        version: doc.version,
        defaultAccess: doc.defaultAccess as DocumentDefaultAccess,
        ...(accessMeta ? accessMeta : {}),
        deletedAt: doc.deletedAt ? doc.deletedAt.toISOString() : null,
        createdBy: doc.createdBy,
        updatedBy: doc.updatedBy,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString()
    };
}

async function assertActiveParent(workspaceId: string, parentId: string | null): Promise<void> {
    if (!parentId) return;
    const [parent] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(
            and(
                eq(documents.id, parentId),
                eq(documents.workspaceId, workspaceId),
                isNull(documents.deletedAt)
            )
        )
        .limit(1);
    if (!parent) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }
}

async function getNextSiblingPosition(workspaceId: string, parentId: string | null): Promise<number> {
    const siblings = await db
        .select({ position: documents.position })
        .from(documents)
        .where(
            and(
                eq(documents.workspaceId, workspaceId),
                parentId ? eq(documents.parentId, parentId) : isNull(documents.parentId),
                isNull(documents.deletedAt)
            )
        )
        .orderBy(desc(documents.position))
        .limit(1);
    return (siblings[0]?.position ?? 0) + 1000;
}

function collectSubtreeIds(
    allRows: Array<{ id: string; parentId: string | null }>,
    rootId: string
): string[] {
    const childrenMap = new Map<string, string[]>();
    for (const row of allRows) {
        if (!row.parentId) {
            continue;
        }
        const list = childrenMap.get(row.parentId) ?? [];
        list.push(row.id);
        childrenMap.set(row.parentId, list);
    }

    const result: string[] = [];
    const queue = [rootId];
    while (queue.length > 0) {
        const cur = queue.shift()!;
        result.push(cur);
        for (const child of childrenMap.get(cur) ?? []) {
            queue.push(child);
        }
    }
    return result;
}

documentRoutes.get('/tree', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const perms = c.get('workspacePermissions')!;
    if (!perms.docView) {
        return c.json({ data: [] });
    }

    const [rows, acl] = await Promise.all([
        db
            .select({
                id: documents.id,
                workspaceId: documents.workspaceId,
                parentId: documents.parentId,
                title: documents.title,
                icon: documents.icon,
                position: documents.position,
                version: documents.version,
                defaultAccess: documents.defaultAccess,
                updatedAt: documents.updatedAt
            })
            .from(documents)
            .where(and(eq(documents.workspaceId, workspaceId), isNull(documents.deletedAt)))
            .orderBy(asc(documents.position), asc(documents.createdAt)),
        loadWorkspaceDocumentAccess(workspaceId, user.id, role)
    ]);

    const rowById = new Map(rows.map((r) => [r.id, r]));
    const visibleIds = new Set<string>();
    for (const r of rows) {
        if (hasAtLeastAccess(acl.getAccess(r.id), 'view')) {
            visibleIds.add(r.id);
            // 비공개 카테고리 하위에 개별 허용된 문서가 있을 때 트리 구조가 끊기지 않도록 상위 경로 유지
            let parentId = r.parentId;
            const seen = new Set<string>();
            while (parentId && !seen.has(parentId)) {
                seen.add(parentId);
                visibleIds.add(parentId);
                parentId = rowById.get(parentId)?.parentId ?? null;
            }
        }
    }

    return c.json({
        data: rows
            .filter((r) => visibleIds.has(r.id))
            .map((r) => ({
                ...r,
                defaultAccess: r.defaultAccess as DocumentDefaultAccess,
                access: applyGlobalDocCap(acl.getAccess(r.id), perms),
                isRestricted: acl.restrictedIds.has(r.id),
                updatedAt: r.updatedAt.toISOString()
            }))
    });
});

documentRoutes.get('/trash', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const perms = c.get('workspacePermissions')!;
    if (!perms.docView) {
        return c.json({ data: [] });
    }

    const [rows, acl] = await Promise.all([
        db
            .select({
                id: documents.id,
                parentId: documents.parentId,
                title: documents.title,
                icon: documents.icon,
                deletedAt: documents.deletedAt,
                deletedBy: documents.deletedBy
            })
            .from(documents)
            .where(and(eq(documents.workspaceId, workspaceId), isNotNull(documents.deletedAt)))
            .orderBy(desc(documents.deletedAt)),
        loadWorkspaceDocumentAccess(workspaceId, user.id, role)
    ]);

    return c.json({
        data: rows
            .filter((r) => hasAtLeastAccess(acl.getAccess(r.id), 'view'))
            .map((r) => ({
                ...r,
                deletedAt: r.deletedAt!.toISOString()
            }))
    });
});

documentRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docCreate) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = createDocumentSchema.parse(await c.req.json());

    const parentId = body.parentId ?? null;
    await assertActiveParent(workspaceId, parentId);
    if (parentId) {
        await requireDocumentAccess(workspaceId, parentId, user.id, role, 'edit');
    }

    const nextPosition = await getNextSiblingPosition(workspaceId, parentId);
    const contentJson = body.contentJson ?? EMPTY_DOC;
    const searchText = extractPlainText(contentJson);

    const { created, notifiedUserIds } = await db.transaction(async (tx) => {
        const [doc] = await tx
            .insert(documents)
            .values({
                workspaceId,
                parentId,
                title: body.title ?? '',
                icon: body.icon ?? null,
                contentJson,
                searchText,
                position: nextPosition,
                version: 1,
                createdBy: user.id,
                updatedBy: user.id
            })
            .returning();

        await syncEntityLinks(tx, workspaceId, 'doc', doc!.id, contentJson);
        if (doc!.parentId !== null) {
            await recordDocumentVersion(tx, {
                workspaceId,
                documentId: doc!.id,
                title: doc!.title,
                contentJson,
                editedBy: user.id
            });
        }
        const notified = await insertNewMentionNotifications(
            tx,
            workspaceId,
            doc!.id,
            user.id,
            null,
            contentJson
        );
        return { created: doc!, notifiedUserIds: notified };
    });

    for (const uid of notifiedUserIds) {
        realtimeHub.broadcast(
            workspaceId,
            { type: 'notification.created', userId: uid },
            { onlyUserIds: new Set([uid]) }
        );
    }

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: created.id },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({ data: serializeDocument(created) }, 201);
});

documentRoutes.post('/import-markdown', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docCreate) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = importMarkdownSchema.parse(await c.req.json());

    const { inferredTitle, doc } = markdownToProsemirror(body.markdown);
    const title = (body.title?.trim() || inferredTitle || 'Imported document').slice(0, 200);
    const parentId = body.parentId ?? null;
    await assertActiveParent(workspaceId, parentId);
    if (parentId) {
        await requireDocumentAccess(workspaceId, parentId, user.id, role, 'edit');
    }

    const searchText = extractPlainText(doc);
    const nextPosition = await getNextSiblingPosition(workspaceId, parentId);

    const created = await db.transaction(async (tx) => {
        const [inserted] = await tx
            .insert(documents)
            .values({
                workspaceId,
                parentId,
                title,
                contentJson: doc,
                searchText,
                position: nextPosition,
                version: 1,
                createdBy: user.id,
                updatedBy: user.id
            })
            .returning();

        await syncEntityLinks(tx, workspaceId, 'doc', inserted!.id, doc);
        if (inserted!.parentId !== null) {
            await recordDocumentVersion(tx, {
                workspaceId,
                documentId: inserted!.id,
                title: inserted!.title,
                contentJson: doc,
                editedBy: user.id
            });
        }
        return inserted!;
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: created.id },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({ data: serializeDocument(created) }, 201);
});

documentRoutes.get('/:id/export.md', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'view');

    const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .limit(1);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const md = prosemirrorToMarkdown(doc.title, doc.contentJson as ProseMirrorDoc);
    const filename = `${sanitizeFilename(doc.title || 'untitled')}.md`;

    return new Response(md, {
        status: 200,
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': buildContentDisposition('attachment', filename),
            'X-Content-Type-Options': 'nosniff'
        }
    });
});

documentRoutes.get('/:id/permissions', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'manage');

    const [[doc], overrides] = await Promise.all([
        db
            .select({
                id: documents.id,
                parentId: documents.parentId,
                defaultAccess: documents.defaultAccess
            })
            .from(documents)
            .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
            .limit(1),
        db
            .select({
                userId: documentPermissions.userId,
                access: documentPermissions.access
            })
            .from(documentPermissions)
            .where(
                and(
                    eq(documentPermissions.documentId, docId),
                    eq(documentPermissions.workspaceId, workspaceId)
                )
            )
    ]);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    return c.json({
        data: {
            documentId: doc.id,
            parentId: doc.parentId,
            defaultAccess: doc.defaultAccess as DocumentDefaultAccess,
            overrides: overrides.map((o) => ({
                userId: o.userId,
                access: o.access as DocumentAccessLevel
            }))
        }
    });
});

documentRoutes.put('/:id/permissions', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const body = updateDocumentPermissionsSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'manage');

    const [doc] = await db
        .select({ id: documents.id, parentId: documents.parentId })
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .limit(1);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    // 중복 userId 제거 및 동일 워크스페이스 소속 일반 멤버만 허용 (IDOR 방지)
    const deduped = new Map<string, DocumentAccessLevel>();
    for (const item of body.overrides) {
        deduped.set(item.userId, item.access);
    }
    const requestedUserIds = Array.from(deduped.keys());
    const validOverrides: Array<{ userId: string; access: DocumentAccessLevel }> = [];

    if (requestedUserIds.length > 0) {
        const wsMembers = await db
            .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    inArray(workspaceMembers.userId, requestedUserIds)
                )
            );
        const memberRoleById = new Map(wsMembers.map((m) => [m.userId, m.role]));
        for (const [uid, access] of deduped) {
            const memberRole = memberRoleById.get(uid);
            if (!memberRole) {
                throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'overrides' });
            }
            // owner/admin은 항상 전체 관리 권한이므로 개별 오버라이드 행 저장 생략
            if (memberRole === 'member') {
                validOverrides.push({ userId: uid, access });
            }
        }
    }

    await db.transaction(async (tx) => {
        await tx
            .update(documents)
            .set({ defaultAccess: body.defaultAccess, updatedAt: new Date() })
            .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)));

        await tx
            .delete(documentPermissions)
            .where(
                and(
                    eq(documentPermissions.documentId, docId),
                    eq(documentPermissions.workspaceId, workspaceId)
                )
            );

        if (validOverrides.length > 0) {
            await tx.insert(documentPermissions).values(
                validOverrides.map((item) => ({
                    documentId: docId,
                    userId: item.userId,
                    workspaceId,
                    access: item.access
                }))
            );
        }
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: docId },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({
        data: {
            documentId: doc.id,
            parentId: doc.parentId,
            defaultAccess: body.defaultAccess,
            overrides: validOverrides
        }
    });
});

documentRoutes.get('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const perms = c.get('workspacePermissions')!;
    if (!perms.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const [[doc], acl] = await Promise.all([
        db
            .select()
            .from(documents)
            .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
            .limit(1),
        loadWorkspaceDocumentAccess(workspaceId, user.id, role)
    ]);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const access = applyGlobalDocCap(acl.getAccess(doc.id), perms);
    if (!hasAtLeastAccess(access, 'view')) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    return c.json({
        data: serializeDocument(doc, {
            access,
            isRestricted: acl.restrictedIds.has(doc.id)
        })
    });
});

documentRoutes.get('/:id/versions', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'view');

    const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .limit(1);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const fetchVersions = () =>
        db
            .select({
                id: documentVersions.id,
                documentId: documentVersions.documentId,
                versionNumber: documentVersions.versionNumber,
                title: documentVersions.title,
                editedBy: documentVersions.editedBy,
                editorName: users.name,
                restoredFromVersion: documentVersions.restoredFromVersion,
                createdAt: documentVersions.createdAt
            })
            .from(documentVersions)
            .leftJoin(users, eq(documentVersions.editedBy, users.id))
            .where(
                and(
                    eq(documentVersions.documentId, docId),
                    eq(documentVersions.workspaceId, workspaceId)
                )
            )
            .orderBy(desc(documentVersions.versionNumber))
            .limit(100);

    let rows = await fetchVersions();

    // 마이그레이션 이전 기존 문서에 버전 기록이 없으면 현재 상태를 초기 v1으로 보충
    if (rows.length === 0 && doc.parentId !== null) {
        await db.transaction(async (tx) => {
            const [existing] = await tx
                .select({ id: documentVersions.id })
                .from(documentVersions)
                .where(eq(documentVersions.documentId, docId))
                .limit(1);
            if (!existing) {
                await recordDocumentVersion(tx, {
                    workspaceId,
                    documentId: doc.id,
                    title: doc.title,
                    contentJson: doc.contentJson,
                    editedBy: doc.updatedBy ?? doc.createdBy
                });
            }
        });
        rows = await fetchVersions();
    }

    return c.json({
        data: rows.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString()
        }))
    });
});

documentRoutes.get('/:id/versions/:versionId', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const versionId = c.req.param('versionId');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'view');

    const [row] = await db
        .select({
            id: documentVersions.id,
            documentId: documentVersions.documentId,
            versionNumber: documentVersions.versionNumber,
            title: documentVersions.title,
            contentJson: documentVersions.contentJson,
            editedBy: documentVersions.editedBy,
            editorName: users.name,
            restoredFromVersion: documentVersions.restoredFromVersion,
            createdAt: documentVersions.createdAt
        })
        .from(documentVersions)
        .leftJoin(users, eq(documentVersions.editedBy, users.id))
        .where(
            and(
                eq(documentVersions.id, versionId),
                eq(documentVersions.documentId, docId),
                eq(documentVersions.workspaceId, workspaceId)
            )
        )
        .limit(1);

    if (!row) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    return c.json({
        data: {
            ...row,
            createdAt: row.createdAt.toISOString()
        }
    });
});

documentRoutes.post('/:id/versions/:versionId/restore', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const versionId = c.req.param('versionId');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = restoreDocumentVersionSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    const { restored, latestVersionNumber } = await db.transaction(async (tx) => {
        const [targetVersion] = await tx
            .select()
            .from(documentVersions)
            .where(
                and(
                    eq(documentVersions.id, versionId),
                    eq(documentVersions.documentId, docId),
                    eq(documentVersions.workspaceId, workspaceId)
                )
            )
            .limit(1);

        if (!targetVersion) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // 낙관적 잠금 검증 후 과거 스냅샷 내용을 현재 문서에 적용 (과거 버전은 불변 유지)
        const updatedRows = await tx
            .update(documents)
            .set({
                title: targetVersion.title,
                contentJson: targetVersion.contentJson,
                searchText: extractPlainText(targetVersion.contentJson),
                version: body.expectedRevision + 1,
                updatedBy: user.id,
                updatedAt: new Date()
            })
            .where(
                and(
                    eq(documents.id, docId),
                    eq(documents.workspaceId, workspaceId),
                    isNull(documents.deletedAt),
                    eq(documents.version, body.expectedRevision)
                )
            )
            .returning();

        const updatedDoc = updatedRows[0];
        if (!updatedDoc) {
            const [current] = await tx
                .select({ id: documents.id, version: documents.version, deletedAt: documents.deletedAt })
                .from(documents)
                .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
                .limit(1);

            if (!current || current.deletedAt) {
                throw new AppError(404, ERROR_CODES.NOT_FOUND);
            }
            throw new AppError(409, ERROR_CODES.DOC_VERSION_CONFLICT, {
                serverVersion: current.version
            });
        }

        await syncEntityLinks(tx, workspaceId, 'doc', updatedDoc.id, targetVersion.contentJson);

        // 복원 작업 자체도 새로운 버전으로 append-only 기록
        const createdVersion = await recordDocumentVersion(tx, {
            workspaceId,
            documentId: updatedDoc.id,
            title: targetVersion.title,
            contentJson: targetVersion.contentJson,
            editedBy: user.id,
            restoredFromVersion: targetVersion.versionNumber
        });

        return {
            restored: updatedDoc,
            latestVersionNumber: createdVersion.versionNumber
        };
    });

    const clientId = c.req.header('x-client-id');
    realtimeHub.broadcast(
        workspaceId,
        {
            type: 'doc.saved',
            docId: restored.id,
            userId: user.id,
            title: restored.title,
            contentJson: restored.contentJson as ProseMirrorDoc,
            version: restored.version,
            updatedAt: restored.updatedAt.toISOString()
        },
        clientId ? { excludeClientId: clientId } : { excludeUserId: user.id }
    );
    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: restored.id },
        clientId ? { excludeClientId: clientId } : undefined
    );

    return c.json({
        data: {
            ...serializeDocument(restored),
            versionSnapshotCreated: true,
            latestVersionNumber
        }
    });
});

documentRoutes.patch('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = updateDocumentSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    const result = await db.transaction(async (tx) => {
        const [current] = await tx
            .select()
            .from(documents)
            .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
            .limit(1);

        if (!current || current.deletedAt) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        if (current.version !== body.version) {
            throw new AppError(409, ERROR_CODES.DOC_VERSION_CONFLICT, {
                serverVersion: current.version
            });
        }

        const nextTitle = body.title ?? current.title;
        const nextIcon = body.icon !== undefined ? body.icon : current.icon;
        const nextContentJson = body.contentJson ?? current.contentJson;
        const prevHash = computeDocumentContentHash(current.title, current.contentJson);
        const nextHash = computeDocumentContentHash(nextTitle, nextContentJson);

        // 동일 콘텐츠 중복 저장 방지 (단, 명시적 스냅샷 요청 시 미기록 변경분만 버전에 반영)
        if (prevHash === nextHash && nextIcon === current.icon) {
            if (current.parentId !== null && body.createVersionSnapshot) {
                const snap = await maybeRecordVersionOnSave(tx, {
                    workspaceId,
                    documentId: current.id,
                    previousTitle: current.title,
                    previousContentJson: current.contentJson,
                    previousEditedBy: current.updatedBy,
                    nextTitle: current.title,
                    nextContentJson: current.contentJson,
                    actorId: user.id,
                    forceSnapshot: true,
                    windowSec: body.versionWindowSec
                });
                return {
                    saved: current,
                    changed: false,
                    versionSnapshotCreated: snap.created,
                    latestVersionNumber: snap.versionNumber
                };
            }
            return {
                saved: current,
                changed: false,
                versionSnapshotCreated: false,
                latestVersionNumber: undefined
            };
        }

        const nextValues: Record<string, unknown> = {
            version: body.version + 1,
            updatedBy: user.id,
            updatedAt: new Date()
        };
        if (body.title !== undefined) {
            nextValues.title = body.title;
        }
        if (body.icon !== undefined) {
            nextValues.icon = body.icon;
        }
        if (body.contentJson !== undefined) {
            nextValues.contentJson = body.contentJson;
            nextValues.searchText = extractPlainText(body.contentJson);
        }

        // 낙관적 잠금: 클라이언트가 보낸 version과 일치할 때만 갱신
        const rows = await tx
            .update(documents)
            .set(nextValues)
            .where(
                and(
                    eq(documents.id, docId),
                    eq(documents.workspaceId, workspaceId),
                    isNull(documents.deletedAt),
                    eq(documents.version, body.version)
                )
            )
            .returning();

        const saved = rows[0];
        if (!saved) {
            const [latest] = await tx
                .select({ id: documents.id, version: documents.version, deletedAt: documents.deletedAt })
                .from(documents)
                .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
                .limit(1);

            if (!latest || latest.deletedAt) {
                throw new AppError(404, ERROR_CODES.NOT_FOUND);
            }
            throw new AppError(409, ERROR_CODES.DOC_VERSION_CONFLICT, {
                serverVersion: latest.version
            });
        }

        if (body.contentJson !== undefined) {
            await syncEntityLinks(tx, workspaceId, 'doc', saved.id, body.contentJson);
        }

        let versionSnapshotCreated = false;
        let latestVersionNumber: number | undefined;
        if (saved.parentId !== null) {
            const snap = await maybeRecordVersionOnSave(tx, {
                workspaceId,
                documentId: saved.id,
                previousTitle: current.title,
                previousContentJson: current.contentJson,
                previousEditedBy: current.updatedBy,
                nextTitle: saved.title,
                nextContentJson: saved.contentJson,
                actorId: user.id,
                forceSnapshot: body.createVersionSnapshot,
                windowSec: body.versionWindowSec
            });
            versionSnapshotCreated = snap.created;
            latestVersionNumber = snap.versionNumber;
        }

        return { saved, changed: true, versionSnapshotCreated, latestVersionNumber };
    });

    if (result.changed) {
        const clientId = c.req.header('x-client-id');
        realtimeHub.broadcast(
            workspaceId,
            {
                type: 'doc.saved',
                docId: result.saved.id,
                userId: user.id,
                title: result.saved.title,
                contentJson: result.saved.contentJson as ProseMirrorDoc,
                version: result.saved.version,
                updatedAt: result.saved.updatedAt.toISOString()
            },
            clientId ? { excludeClientId: clientId } : { excludeUserId: user.id }
        );
    }

    return c.json({
        data: {
            ...serializeDocument(result.saved),
            versionSnapshotCreated: result.versionSnapshotCreated,
            latestVersionNumber: result.latestVersionNumber
        }
    });
});

// 문서 본문에서 @멤버 선택 시 저장을 기다리지 않고 즉시 Inbox 알림 발행
documentRoutes.post('/:id/mention', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = docMentionSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    if (body.userId === user.id) {
        return c.json({ data: { notified: false } });
    }

    const [[doc], [member]] = await Promise.all([
        db
            .select({ id: documents.id })
            .from(documents)
            .where(
                and(
                    eq(documents.id, docId),
                    eq(documents.workspaceId, workspaceId),
                    isNull(documents.deletedAt)
                )
            )
            .limit(1),
        db
            .select({ userId: workspaceMembers.userId })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, body.userId)
                )
            )
            .limit(1)
    ]);

    if (!doc || !member) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    await db.insert(notifications).values({
        workspaceId,
        userId: body.userId,
        actorId: user.id,
        kind: 'mentioned',
        entityType: 'doc',
        entityId: docId
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'notification.created', userId: body.userId },
        { onlyUserIds: new Set([body.userId]) }
    );

    return c.json({ data: { notified: true } }, 201);
});

// 실시간 문서 열람·마우스 포인터/커서 위치 프레즌스 갱신
documentRoutes.post('/:id/presence', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = docPresenceSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'view');

    const [doc] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(
            and(
                eq(documents.id, docId),
                eq(documents.workspaceId, workspaceId),
                isNull(documents.deletedAt)
            )
        )
        .limit(1);
    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const users = realtimeHub.updateDocPresence(
        workspaceId,
        docId,
        { id: user.id, name: user.name },
        {
            cursorX: body.cursorX,
            cursorY: body.cursorY,
            isTyping: body.isTyping,
            leaving: body.leaving
        }
    );
    return c.json({ data: { users } });
});

// DB 저장 없이 열람 중인 다른 탭·멤버에게 편집 내용을 즉시 라이브 중계
documentRoutes.post('/:id/live', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = docLiveUpdateSchema.parse(await c.req.json());
    const clientId = c.req.header('x-client-id');

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    const [doc] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(
            and(
                eq(documents.id, docId),
                eq(documents.workspaceId, workspaceId),
                isNull(documents.deletedAt)
            )
        )
        .limit(1);
    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    realtimeHub.updateDocPresence(
        workspaceId,
        docId,
        { id: user.id, name: user.name },
        { cursorX: body.cursorX, cursorY: body.cursorY, isTyping: true }
    );

    realtimeHub.broadcast(
        workspaceId,
        {
            type: 'doc.live',
            docId,
            userId: user.id,
            userName: user.name,
            color: getCollaboratorColor(user.id),
            title: body.title,
            contentJson: body.contentJson
        },
        clientId ? { excludeClientId: clientId } : { excludeUserId: user.id }
    );

    return c.json({ data: { ok: true } });
});

documentRoutes.patch('/:id/move', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = moveDocumentSchema.parse(await c.req.json());

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');
    if (body.parentId !== null) {
        await requireDocumentAccess(workspaceId, body.parentId, user.id, role, 'edit');
    }

    const allActive = await db
        .select({ id: documents.id, parentId: documents.parentId })
        .from(documents)
        .where(and(eq(documents.workspaceId, workspaceId), isNull(documents.deletedAt)));

    if (!allActive.some((d) => d.id === docId)) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    if (body.parentId !== null) {
        if (!allActive.some((d) => d.id === body.parentId)) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        // 자기 자신 또는 자신의 하위 문서로 이동하는 순환 트리 차단
        const subtree = new Set(collectSubtreeIds(allActive, docId));
        if (subtree.has(body.parentId)) {
            throw new AppError(400, ERROR_CODES.VALIDATION, { reason: 'cycle' });
        }
    }

    const [moved] = await db
        .update(documents)
        .set({
            parentId: body.parentId,
            position: body.position,
            updatedAt: new Date()
        })
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .returning({
            id: documents.id,
            parentId: documents.parentId,
            position: documents.position,
            updatedAt: documents.updatedAt
        });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: docId },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({
        data: {
            ...moved!,
            updatedAt: moved!.updatedAt.toISOString()
        }
    });
});

documentRoutes.delete('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    const permanent = c.req.query('permanent') === 'true';

    const [target] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .limit(1);

    if (!target) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    if (!c.get('workspacePermissions')?.docDelete) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const access = await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    if (permanent) {
        // RBAC: Member는 본인 작성 문서이거나 전체 관리(manage) 권한이 있을 때만 영구 삭제 가능
        if (role === 'member' && access !== 'manage' && target.createdBy !== user.id) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }
        const allWs = await db
            .select({ id: documents.id, parentId: documents.parentId })
            .from(documents)
            .where(eq(documents.workspaceId, workspaceId));
        const ids = collectSubtreeIds(allWs, docId);
        await db
            .delete(documents)
            .where(and(eq(documents.workspaceId, workspaceId), inArray(documents.id, ids)));
        realtimeHub.broadcast(
            workspaceId,
            { type: 'workspace.invalidate', scope: 'docs', entityId: docId },
            { excludeClientId: c.req.header('x-client-id') }
        );
        return c.json({ data: { deletedIds: ids, permanent: true } });
    }

    // Soft Delete: 하위 트리 전체를 함께 휴지통으로 이동
    const activeRows = await db
        .select({ id: documents.id, parentId: documents.parentId })
        .from(documents)
        .where(and(eq(documents.workspaceId, workspaceId), isNull(documents.deletedAt)));

    const ids = collectSubtreeIds(activeRows, docId);
    const now = new Date();

    await db
        .update(documents)
        .set({ deletedAt: now, deletedBy: user.id })
        .where(and(eq(documents.workspaceId, workspaceId), inArray(documents.id, ids)));

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: docId },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({ data: { deletedIds: ids, permanent: false } });
});

documentRoutes.post('/:id/duplicate', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docCreate) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    const [source] = await db
        .select()
        .from(documents)
        .where(
            and(
                eq(documents.id, docId),
                eq(documents.workspaceId, workspaceId),
                isNull(documents.deletedAt)
            )
        )
        .limit(1);

    if (!source) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const nextPosition = await getNextSiblingPosition(workspaceId, source.parentId);
    const copyTitle = `${source.title.trim() || 'Untitled'} (Copy)`.slice(0, 200);
    const contentJson = source.contentJson as ProseMirrorDoc;

    const duplicated = await db.transaction(async (tx) => {
        const [inserted] = await tx
            .insert(documents)
            .values({
                workspaceId,
                parentId: source.parentId,
                title: copyTitle,
                icon: source.icon,
                contentJson,
                searchText: extractPlainText(contentJson),
                position: nextPosition,
                version: 1,
                createdBy: user.id,
                updatedBy: user.id
            })
            .returning();

        await syncEntityLinks(tx, workspaceId, 'doc', inserted!.id, contentJson);
        if (inserted!.parentId !== null) {
            await recordDocumentVersion(tx, {
                workspaceId,
                documentId: inserted!.id,
                title: inserted!.title,
                contentJson,
                editedBy: user.id
            });
        }
        return inserted!;
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: duplicated.id },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({ data: serializeDocument(duplicated) }, 201);
});

documentRoutes.post('/:id/restore', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;
    if (!c.get('workspacePermissions')?.docDelete) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await requireDocumentAccess(workspaceId, docId, user.id, role, 'edit');

    const allWs = await db
        .select({
            id: documents.id,
            parentId: documents.parentId,
            deletedAt: documents.deletedAt
        })
        .from(documents)
        .where(eq(documents.workspaceId, workspaceId));

    const target = allWs.find((d) => d.id === docId);
    if (!target || !target.deletedAt) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    // 부모가 휴지통에 있거나 삭제되었다면 기존 활성 카테고리 하위로 복원 (없으면 루트)
    const parent = target.parentId ? allWs.find((d) => d.id === target.parentId) : null;
    const needsReparent = Boolean(target.parentId && (!parent || parent.deletedAt !== null));
    const fallbackCategory = needsReparent
        ? allWs.find((d) => d.parentId === null && d.deletedAt === null)
        : null;

    const trashedRows = allWs.filter((d) => d.deletedAt !== null);
    const restoreIds = collectSubtreeIds(trashedRows, docId);

    await db.transaction(async (tx) => {
        await tx
            .update(documents)
            .set({ deletedAt: null, deletedBy: null })
            .where(and(eq(documents.workspaceId, workspaceId), inArray(documents.id, restoreIds)));

        if (needsReparent) {
            await tx
                .update(documents)
                .set({ parentId: fallbackCategory?.id ?? null })
                .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)));
        }
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'docs', entityId: docId },
        { excludeClientId: c.req.header('x-client-id') }
    );

    return c.json({
        data: {
            restoredIds: restoreIds,
            promotedToRoot: needsReparent && !fallbackCategory
        }
    });
});
