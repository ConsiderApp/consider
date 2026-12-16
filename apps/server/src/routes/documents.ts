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
    updateDocumentSchema,
    type ProseMirrorDoc
} from '@consider/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { documents, notifications, workspaceMembers } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { syncEntityLinks } from '../services/doc-links.js';
import { getCollaboratorColor, realtimeHub } from '../services/realtime.js';
import { sanitizeFilename } from '../services/upload-security.js';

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

function serializeDocument(doc: DocumentRow) {
    return {
        id: doc.id,
        workspaceId: doc.workspaceId,
        parentId: doc.parentId,
        title: doc.title,
        icon: doc.icon,
        contentJson: doc.contentJson,
        position: doc.position,
        version: doc.version,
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
    const rows = await db
        .select({
            id: documents.id,
            workspaceId: documents.workspaceId,
            parentId: documents.parentId,
            title: documents.title,
            icon: documents.icon,
            position: documents.position,
            version: documents.version,
            updatedAt: documents.updatedAt
        })
        .from(documents)
        .where(and(eq(documents.workspaceId, workspaceId), isNull(documents.deletedAt)))
        .orderBy(asc(documents.position), asc(documents.createdAt));

    return c.json({
        data: rows.map((r) => ({
            ...r,
            updatedAt: r.updatedAt.toISOString()
        }))
    });
});

documentRoutes.get('/trash', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const rows = await db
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
        .orderBy(desc(documents.deletedAt));

    return c.json({
        data: rows.map((r) => ({
            ...r,
            deletedAt: r.deletedAt!.toISOString()
        }))
    });
});

documentRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const body = createDocumentSchema.parse(await c.req.json());

    const parentId = body.parentId ?? null;
    await assertActiveParent(workspaceId, parentId);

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
    const body = importMarkdownSchema.parse(await c.req.json());

    const { inferredTitle, doc } = markdownToProsemirror(body.markdown);
    const title = (body.title?.trim() || inferredTitle || 'Imported document').slice(0, 200);
    const parentId = body.parentId ?? null;
    await assertActiveParent(workspaceId, parentId);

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
            'Content-Disposition': `attachment; filename="${filename}"`,
            'X-Content-Type-Options': 'nosniff'
        }
    });
});

documentRoutes.get('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');

    const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, docId), eq(documents.workspaceId, workspaceId)))
        .limit(1);

    if (!doc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    return c.json({ data: serializeDocument(doc) });
});

documentRoutes.patch('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const body = updateDocumentSchema.parse(await c.req.json());

    const updated = await db.transaction(async (tx) => {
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

        if (body.contentJson !== undefined) {
            await syncEntityLinks(tx, workspaceId, 'doc', saved.id, body.contentJson);
        }

        return saved;
    });

    const clientId = c.req.header('x-client-id');
    realtimeHub.broadcast(
        workspaceId,
        {
            type: 'doc.saved',
            docId: updated.id,
            userId: user.id,
            title: updated.title,
            contentJson: updated.contentJson as ProseMirrorDoc,
            version: updated.version,
            updatedAt: updated.updatedAt.toISOString()
        },
        clientId ? { excludeClientId: clientId } : { excludeUserId: user.id }
    );

    return c.json({ data: serializeDocument(updated) });
});

// 문서 본문에서 @멤버 선택 시 저장을 기다리지 않고 즉시 Inbox 알림 발행
documentRoutes.post('/:id/mention', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const docId = c.req.param('id');
    const user = c.get('user');
    const body = docMentionSchema.parse(await c.req.json());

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
    const body = docPresenceSchema.parse(await c.req.json());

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
    const body = docLiveUpdateSchema.parse(await c.req.json());
    const clientId = c.req.header('x-client-id');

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
    const body = moveDocumentSchema.parse(await c.req.json());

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

    if (permanent) {
        // RBAC: Member는 본인 작성 문서만 영구 삭제 가능
        if (role === 'member' && target.createdBy !== user.id) {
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
