import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { documents, issues, notifications, users, workspaces } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';

export const notificationRoutes = new Hono<{ Variables: AuthContextVariables }>();

notificationRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

notificationRoutes.get('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');

    const rows = await db
        .select({
            id: notifications.id,
            kind: notifications.kind,
            entityType: notifications.entityType,
            entityId: notifications.entityId,
            actorName: users.name,
            readAt: notifications.readAt,
            createdAt: notifications.createdAt
        })
        .from(notifications)
        .leftJoin(users, eq(notifications.actorId, users.id))
        .where(and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, user.id)))
        .orderBy(desc(notifications.createdAt))
        .limit(50);

    const issueIds = rows.filter((r) => r.entityType === 'issue').map((r) => r.entityId);
    const docIds = rows.filter((r) => r.entityType === 'doc').map((r) => r.entityId);

    const [[ws], issueRows, docRows] = await Promise.all([
        db
            .select({ issuePrefix: workspaces.issuePrefix })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .limit(1),
        issueIds.length > 0
            ? db
                  .select({ id: issues.id, number: issues.number, title: issues.title })
                  .from(issues)
                  .where(and(eq(issues.workspaceId, workspaceId), inArray(issues.id, issueIds)))
            : Promise.resolve([]),
        docIds.length > 0
            ? db
                  .select({ id: documents.id, title: documents.title })
                  .from(documents)
                  .where(and(eq(documents.workspaceId, workspaceId), inArray(documents.id, docIds)))
            : Promise.resolve([])
    ]);

    const prefix = ws?.issuePrefix ?? 'CON';
    const issueMap = new Map(issueRows.map((i) => [i.id, i]));
    const docMap = new Map(docRows.map((d) => [d.id, d]));

    const items = rows.map((r) => {
        if (r.entityType === 'issue') {
            const issue = issueMap.get(r.entityId);
            return {
                id: r.id,
                kind: r.kind,
                entityType: 'issue' as const,
                entityId: r.entityId,
                entityTitle: issue?.title ?? 'Deleted issue',
                entityKey: issue ? `${prefix}-${issue.number}` : null,
                actorName: r.actorName,
                readAt: r.readAt ? r.readAt.toISOString() : null,
                createdAt: r.createdAt.toISOString()
            };
        }
        const doc = docMap.get(r.entityId);
        return {
            id: r.id,
            kind: r.kind,
            entityType: 'doc' as const,
            entityId: r.entityId,
            entityTitle: doc?.title || 'Untitled',
            entityKey: null,
            actorName: r.actorName,
            readAt: r.readAt ? r.readAt.toISOString() : null,
            createdAt: r.createdAt.toISOString()
        };
    });

    const unreadCount = items.filter((i) => i.readAt === null).length;

    return c.json({ data: { items, unreadCount } });
});

notificationRoutes.patch('/:id/read', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const id = c.req.param('id');

    await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
            and(
                eq(notifications.id, id),
                eq(notifications.workspaceId, workspaceId),
                eq(notifications.userId, user.id)
            )
        );

    return c.json({ data: { ok: true } });
});

notificationRoutes.post('/read-all', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');

    await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
            and(
                eq(notifications.workspaceId, workspaceId),
                eq(notifications.userId, user.id),
                isNull(notifications.readAt)
            )
        );

    return c.json({ data: { ok: true } });
});

notificationRoutes.delete('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const id = c.req.param('id');

    await db
        .delete(notifications)
        .where(
            and(
                eq(notifications.id, id),
                eq(notifications.workspaceId, workspaceId),
                eq(notifications.userId, user.id)
            )
        );

    return c.json({ data: { ok: true } });
});

notificationRoutes.delete('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');

    await db
        .delete(notifications)
        .where(
            and(eq(notifications.workspaceId, workspaceId), eq(notifications.userId, user.id))
        );

    return c.json({ data: { ok: true } });
});
