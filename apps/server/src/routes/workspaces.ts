import {
    createMemberUserSchema,
    createWorkspaceSchema,
    ERROR_CODES,
    memberPermissionsSchema,
    resetWorkspaceSchema,
    resolveMemberPermissions,
    updateWorkspaceSchema,
    type InviteLinkDto,
    type WorkspaceRole
} from '@consider/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { config } from '../config.js';
import { db } from '../db/client.js';
import {
    attachments,
    authTokens,
    cycles,
    documents,
    entityLinks,
    issues,
    labels,
    messages,
    notifications,
    sessions,
    users,
    workspaceMembers,
    workspaces
} from '../db/schema.js';
import { hashPassword, slugifyWorkspace, verifyPassword } from '../lib/crypto.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { createRateLimitMiddleware } from '../middleware/rate-limit.js';
import { realtimeHub } from '../services/realtime.js';
import { deleteUploadedFile } from '../services/storage.js';

export const workspaceRoutes = new Hono<{ Variables: AuthContextVariables }>();

const workspaceResetRateLimit = createRateLimitMiddleware('workspace-reset', 5, 300_000);

workspaceRoutes.use('*', requireAuth);

workspaceRoutes.get('/', async (c) => {
    const user = c.get('user');
    const rows = await db
        .select({
            id: workspaces.id,
            name: workspaces.name,
            slug: workspaces.slug,
            issuePrefix: workspaces.issuePrefix,
            role: workspaceMembers.role,
            permissions: workspaceMembers.permissions
        })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, user.id));

    return c.json({
        data: rows.map((row) => ({
            id: row.id,
            name: row.name,
            slug: row.slug,
            issuePrefix: row.issuePrefix,
            role: row.role as WorkspaceRole,
            permissions: resolveMemberPermissions(row.role as WorkspaceRole, row.permissions)
        }))
    });
});

workspaceRoutes.post('/', async (c) => {
    const user = c.get('user');
    // 일반 멤버가 새 워크스페이스를 생성해 owner 권한을 셀프 획득(권한 상승)하는 경로 차단
    const [adminMembership] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
            and(
                eq(workspaceMembers.userId, user.id),
                inArray(workspaceMembers.role, ['owner', 'admin'])
            )
        )
        .limit(1);
    if (!adminMembership) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const body = createWorkspaceSchema.parse(await c.req.json());
    const slug = `${slugifyWorkspace(body.name)}-${Math.random().toString(36).slice(2, 6)}`;

    const created = await db.transaction(async (tx) => {
        const [ws] = await tx
            .insert(workspaces)
            .values({ name: body.name, slug, issuePrefix: body.issuePrefix })
            .returning();

        await tx.insert(workspaceMembers).values({
            workspaceId: ws!.id,
            userId: user.id,
            role: 'owner'
        });

        return ws!;
    });

    return c.json(
        {
            data: {
                id: created.id,
                name: created.name,
                slug: created.slug,
                issuePrefix: created.issuePrefix,
                role: 'owner' as const
            }
        },
        201
    );
});

workspaceRoutes.patch('/:id', requireWorkspaceRole(['owner', 'admin']), async (c) => {
    const workspaceId = c.req.param('id');
    const body = updateWorkspaceSchema.parse(await c.req.json());

    const [updated] = await db
        .update(workspaces)
        .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.issuePrefix !== undefined ? { issuePrefix: body.issuePrefix } : {})
        })
        .where(eq(workspaces.id, workspaceId))
        .returning({
            id: workspaces.id,
            name: workspaces.name,
            slug: workspaces.slug,
            issuePrefix: workspaces.issuePrefix
        });

    if (!updated) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    return c.json({ data: updated });
});

workspaceRoutes.get('/:id/members', requireWorkspaceRole(['owner', 'admin', 'member']), async (c) => {
    const workspaceId = c.req.param('id');
    const members = await db
        .select({
            userId: users.id,
            email: users.email,
            name: users.name,
            avatarUrl: users.avatarUrl,
            role: workspaceMembers.role,
            permissions: workspaceMembers.permissions,
            mustChangePassword: users.mustChangePassword,
            joinedAt: workspaceMembers.joinedAt
        })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(eq(workspaceMembers.workspaceId, workspaceId));

    return c.json({
        data: members.map((m) => ({
            ...m,
            permissions: resolveMemberPermissions(m.role as WorkspaceRole, m.permissions),
            joinedAt: m.joinedAt.toISOString()
        }))
    });
});

// 관리자 전용: 멤버별 워크스페이스 전체 권한(문서/이슈 보기·생성·수정·삭제) 설정
workspaceRoutes.patch(
    '/:id/members/:userId/permissions',
    requireWorkspaceRole(['owner', 'admin']),
    async (c) => {
        const workspaceId = c.req.param('id');
        const targetUserId = c.req.param('userId');
        const body = memberPermissionsSchema.parse(await c.req.json());

        const [target] = await db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, targetUserId)
                )
            )
            .limit(1);

        if (!target) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        if (target.role === 'owner' || target.role === 'admin') {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }

        await db
            .update(workspaceMembers)
            .set({ permissions: body })
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, targetUserId)
                )
            );

        const exclude = { excludeClientId: c.req.header('x-client-id') };
        realtimeHub.broadcast(workspaceId, { type: 'workspace.invalidate', scope: 'members' }, exclude);
        realtimeHub.broadcast(workspaceId, { type: 'workspace.invalidate', scope: 'docs' }, exclude);
        realtimeHub.broadcast(workspaceId, { type: 'workspace.invalidate', scope: 'issues' }, exclude);

        return c.json({ data: { userId: targetUserId, permissions: body } });
    }
);

// 관리자가 직접 멤버 계정 생성 (이메일 인증 미필수, 최초 로그인 비밀번호 변경 유도 옵션)
workspaceRoutes.post(
    '/:id/members/create-user',
    requireWorkspaceRole(['owner', 'admin']),
    async (c) => {
        const workspaceId = c.req.param('id');
        const body = createMemberUserSchema.parse(await c.req.json());
        const passwordHash = await hashPassword(body.password);

        const created = await db.transaction(async (tx) => {
            const [existing] = await tx
                .select({ id: users.id })
                .from(users)
                .where(eq(users.email, body.email))
                .limit(1);

            if (existing) {
                throw new AppError(409, ERROR_CODES.EMAIL_ALREADY_EXISTS);
            }

            const [newUser] = await tx
                .insert(users)
                .values({
                    email: body.email,
                    passwordHash,
                    name: body.name,
                    locale: 'en',
                    mustChangePassword: body.mustChangePassword
                })
                .returning();

            const [member] = await tx
                .insert(workspaceMembers)
                .values({
                    workspaceId,
                    userId: newUser!.id,
                    role: body.role
                })
                .returning();

            return {
                userId: newUser!.id,
                email: newUser!.email,
                name: newUser!.name,
                avatarUrl: newUser!.avatarUrl,
                role: member!.role,
                mustChangePassword: newUser!.mustChangePassword,
                joinedAt: member!.joinedAt.toISOString()
            };
        });

        realtimeHub.broadcast(
            workspaceId,
            { type: 'workspace.invalidate', scope: 'members' },
            { excludeClientId: c.req.header('x-client-id') }
        );

        return c.json({ data: created }, 201);
    }
);

workspaceRoutes.delete(
    '/:id/members/:userId',
    requireWorkspaceRole(['owner', 'admin']),
    async (c) => {
        const workspaceId = c.req.param('id');
        const targetUserId = c.req.param('userId');

        const [target] = await db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, targetUserId)
                )
            )
            .limit(1);

        if (!target) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        if (target.role === 'owner') {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }

        await db.transaction(async (tx) => {
            await tx
                .delete(workspaceMembers)
                .where(
                    and(
                        eq(workspaceMembers.workspaceId, workspaceId),
                        eq(workspaceMembers.userId, targetUserId)
                    )
                );

            // 남은 소속 워크스페이스가 없으면 모든 세션을 즉시 폐기해 즉시 로그아웃 처리
            const remaining = await tx
                .select({ workspaceId: workspaceMembers.workspaceId })
                .from(workspaceMembers)
                .where(eq(workspaceMembers.userId, targetUserId))
                .limit(1);

            if (remaining.length === 0) {
                await tx.delete(sessions).where(eq(sessions.userId, targetUserId));
            }
        });

        realtimeHub.notifyMemberRemoved(workspaceId, targetUserId);
        realtimeHub.broadcast(
            workspaceId,
            { type: 'workspace.invalidate', scope: 'members' },
            { excludeClientId: c.req.header('x-client-id') }
        );

        return c.json({ data: { ok: true } });
    }
);

// 관리자용 워크스페이스 초대 링크 현황 조회 (비밀번호 재설정 토큰은 절대 노출하지 않음)
workspaceRoutes.get('/:id/invites', requireWorkspaceRole(['owner', 'admin']), async (c) => {
    const workspaceId = c.req.param('id');
    const rows = await db
        .select({
            id: authTokens.id,
            displayCode: authTokens.displayCode,
            role: authTokens.role,
            maxUses: authTokens.maxUses,
            useCount: authTokens.useCount,
            expiresAt: authTokens.expiresAt,
            usedAt: authTokens.usedAt,
            createdAt: authTokens.createdAt,
            createdByName: users.name
        })
        .from(authTokens)
        .leftJoin(users, eq(authTokens.createdBy, users.id))
        .where(and(eq(authTokens.workspaceId, workspaceId), eq(authTokens.kind, 'invite')))
        .orderBy(desc(authTokens.createdAt))
        .limit(50);

    const now = Date.now();
    const data: InviteLinkDto[] = rows.map((row) => {
        const remainingUses =
            row.maxUses === null ? null : Math.max(0, row.maxUses - row.useCount);
        const isExpired = row.expiresAt.getTime() <= now;
        const isExhausted =
            row.usedAt !== null || (row.maxUses !== null && row.useCount >= row.maxUses);
        return {
            id: row.id,
            code: row.displayCode ?? null,
            url: row.displayCode ? `${config.appUrl}/invite/${row.displayCode}` : null,
            role: row.role === 'admin' ? 'admin' : 'member',
            maxUses: row.maxUses,
            useCount: row.useCount,
            remainingUses,
            expiresAt: row.expiresAt.toISOString(),
            isExpired,
            isExhausted,
            createdByName: row.createdByName ?? null,
            createdAt: row.createdAt.toISOString()
        };
    });

    return c.json({ data });
});

workspaceRoutes.delete(
    '/:id/invites/:inviteId',
    requireWorkspaceRole(['owner', 'admin']),
    async (c) => {
        const workspaceId = c.req.param('id');
        const inviteId = c.req.param('inviteId');

        const deleted = await db
            .delete(authTokens)
            .where(
                and(
                    eq(authTokens.id, inviteId),
                    eq(authTokens.workspaceId, workspaceId),
                    eq(authTokens.kind, 'invite')
                )
            )
            .returning({ id: authTokens.id });

        if (deleted.length === 0) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        realtimeHub.broadcast(
            workspaceId,
            { type: 'workspace.invalidate', scope: 'members' },
            { excludeClientId: c.req.header('x-client-id') }
        );

        return c.json({ data: { ok: true } });
    }
);

// 워크스페이스 데이터 초기화 (관리자 전용: 워크스페이스와 멤버는 유지하고 문서·이슈·메시지·첨부파일 등만 초기화)
workspaceRoutes.post(
    '/:id/reset',
    requireWorkspaceRole(['owner', 'admin']),
    workspaceResetRateLimit,
    async (c) => {
    const workspaceId = c.req.param('id');
    const user = c.get('user');
    const body = resetWorkspaceSchema.parse(await c.req.json());

    const [[ws], [account]] = await Promise.all([
        db
            .select({ id: workspaces.id, name: workspaces.name })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .limit(1),
        db
            .select({ passwordHash: users.passwordHash })
            .from(users)
            .where(eq(users.id, user.id))
            .limit(1)
    ]);

    if (!ws || !account) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }
    if (body.confirmName !== ws.name.trim()) {
        throw new AppError(400, ERROR_CODES.VALIDATION);
    }
    const validPassword = await verifyPassword(body.password, account.passwordHash);
    if (!validPassword) {
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS);
    }

    const storageKeys = await db.transaction(async (tx) => {
        const attachmentRows = await tx
            .select({ storageKey: attachments.storageKey })
            .from(attachments)
            .where(eq(attachments.workspaceId, workspaceId));

        await tx.delete(documents).where(eq(documents.workspaceId, workspaceId));
        await tx.delete(issues).where(eq(issues.workspaceId, workspaceId));
        await tx.delete(cycles).where(eq(cycles.workspaceId, workspaceId));
        await tx.delete(labels).where(eq(labels.workspaceId, workspaceId));
        await tx.delete(notifications).where(eq(notifications.workspaceId, workspaceId));
        await tx.delete(entityLinks).where(eq(entityLinks.workspaceId, workspaceId));
        await tx.delete(messages).where(eq(messages.workspaceId, workspaceId));
        await tx.delete(attachments).where(eq(attachments.workspaceId, workspaceId));

        await tx
            .update(workspaces)
            .set({ nextIssueNumber: 0 })
            .where(eq(workspaces.id, workspaceId));

        return attachmentRows.map((row) => row.storageKey);
    });

    await Promise.allSettled(storageKeys.map((key) => deleteUploadedFile(key)));

    realtimeHub.clearWorkspacePresence(workspaceId);
    realtimeHub.broadcast(workspaceId, { type: 'workspace.invalidate', scope: 'docs' });
    realtimeHub.broadcast(workspaceId, { type: 'workspace.invalidate', scope: 'issues' });

    return c.json({ data: { ok: true } });
});
