import { createMessageSchema, ERROR_CODES, type MessageDto } from '@consider/shared';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { db } from '../db/client.js';
import { messages, users, workspaceMembers } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { realtimeHub } from '../services/realtime.js';

export const realtimeMessageRoutes = new Hono<{ Variables: AuthContextVariables }>();

realtimeMessageRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

// 워크스페이스 단일 SSE 스트림 (문서 라이브 동기화, 프레즌스, 팀/1:1 메시지, 멘션 알림, 멤버 추방 공용)
realtimeMessageRoutes.get('/events', (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const clientId = (c.req.query('clientId')?.trim() ?? '').slice(0, 64);

    if (!realtimeHub.canSubscribe(workspaceId, user.id)) {
        throw new AppError(429, ERROR_CODES.RATE_LIMITED);
    }

    c.header('Cache-Control', 'no-cache');
    c.header('X-Accel-Buffering', 'no');

    return streamSSE(c, async (stream) => {
        const unsubscribe = realtimeHub.subscribe(
            workspaceId,
            user.id,
            (event) => {
                void stream.writeSSE({
                    event: 'update',
                    data: JSON.stringify(event)
                });
            },
            clientId
        );

        await stream.writeSSE({ event: 'ready', data: '{"ok":true}' });

        let closed = false;
        stream.onAbort(() => {
            closed = true;
            unsubscribe();
        });

        try {
            while (!closed) {
                await stream.sleep(20_000);
                if (closed) break;
                await stream.writeSSE({ event: 'ping', data: String(Date.now()) });
            }
        } finally {
            unsubscribe();
        }
    });
});

// 팀 채널(peerId 없음) 또는 특정 멤버와의 1:1 DM(peerId 지정) 메시지 조회
realtimeMessageRoutes.get('/messages', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const peerId = c.req.query('peerId')?.trim() || null;

    const filter = peerId
        ? and(
              eq(messages.workspaceId, workspaceId),
              or(
                  and(eq(messages.senderId, user.id), eq(messages.recipientId, peerId)),
                  and(eq(messages.senderId, peerId), eq(messages.recipientId, user.id))
              )
          )
        : and(eq(messages.workspaceId, workspaceId), isNull(messages.recipientId));

    const rows = await db
        .select({
            id: messages.id,
            workspaceId: messages.workspaceId,
            senderId: messages.senderId,
            senderName: users.name,
            recipientId: messages.recipientId,
            body: messages.body,
            createdAt: messages.createdAt
        })
        .from(messages)
        .innerJoin(users, eq(messages.senderId, users.id))
        .where(filter)
        .orderBy(desc(messages.createdAt))
        .limit(100);

    const data: MessageDto[] = rows.reverse().map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        senderId: r.senderId,
        senderName: r.senderName,
        recipientId: r.recipientId,
        body: r.body,
        createdAt: r.createdAt.toISOString()
    }));

    return c.json({ data });
});

realtimeMessageRoutes.post('/messages', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const body = createMessageSchema.parse(await c.req.json());
    const recipientId = body.recipientId ?? null;

    if (recipientId) {
        const [member] = await db
            .select({ userId: workspaceMembers.userId })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, recipientId)
                )
            )
            .limit(1);
        if (!member) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
    }

    const [inserted] = await db
        .insert(messages)
        .values({
            workspaceId,
            senderId: user.id,
            recipientId,
            body: body.body
        })
        .returning();

    const message: MessageDto = {
        id: inserted!.id,
        workspaceId: inserted!.workspaceId,
        senderId: inserted!.senderId,
        senderName: user.name,
        recipientId: inserted!.recipientId,
        body: inserted!.body,
        createdAt: inserted!.createdAt.toISOString()
    };

    // 1:1 DM은 발신자·수신자 두 명에게만, 팀 채널은 워크스페이스 전체로 브로드캐스트
    realtimeHub.broadcast(
        workspaceId,
        { type: 'message.created', message },
        recipientId ? { onlyUserIds: new Set([user.id, recipientId]) } : undefined
    );

    return c.json({ data: message }, 201);
});
