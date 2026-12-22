import {
    acceptInviteSchema,
    changePasswordSchema,
    createAuthTokenSchema,
    ERROR_CODES,
    loginSchema,
    resetPasswordSchema,
    resolveMemberPermissions,
    updateProfileSchema,
    type WorkspaceRole
} from '@consider/shared';
import { and, eq, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { authTokens, sessions, users, workspaceMembers, workspaces } from '../db/schema.js';
import { generateOpaqueToken, hashPassword, hashToken, verifyPassword } from '../lib/crypto.js';
import {
    clearSessionCookie,
    createUserSession,
    requireAuth,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { createRateLimitMiddleware, MemoryRateLimiter } from '../middleware/rate-limit.js';
import { realtimeHub } from '../services/realtime.js';
import { getAvailableUpdate } from '../services/update-check.js';

export const authRoutes = new Hono<{ Variables: AuthContextVariables }>();

authRoutes.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
});

const loginRateLimit = createRateLimitMiddleware('auth-login', 10, 60_000);
const loginEmailLimiter = new MemoryRateLimiter(10, 60_000);
const tokenActionRateLimit = createRateLimitMiddleware('auth-token', 10, 60_000);
const passwordActionRateLimit = createRateLimitMiddleware('auth-password', 10, 60_000);

// 존재하지 않는 이메일 로그인 시 타이밍 오라클(계정 열거) 방지를 위한 더미 scrypt 해시
const DUMMY_PASSWORD_HASH =
    'scrypt:0123456789abcdef0123456789abcdef:' + '0'.repeat(128);

const USER_PUBLIC_COLUMNS = {
    id: users.id,
    email: users.email,
    name: users.name,
    avatarUrl: users.avatarUrl,
    locale: users.locale,
    mustChangePassword: users.mustChangePassword
};

async function getMemberRole(
    workspaceId: string,
    userId: string
): Promise<WorkspaceRole | undefined> {
    const [row] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
        .limit(1);
    return row?.role as WorkspaceRole | undefined;
}

async function getUserWorkspaces(userId: string) {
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
        .where(eq(workspaceMembers.userId, userId));

    return rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        issuePrefix: row.issuePrefix,
        role: row.role as WorkspaceRole,
        permissions: resolveMemberPermissions(row.role as WorkspaceRole, row.permissions)
    }));
}

authRoutes.post('/login', loginRateLimit, async (c) => {
    const body = loginSchema.parse(await c.req.json());

    if (!loginEmailLimiter.consume(body.email)) {
        throw new AppError(429, ERROR_CODES.RATE_LIMITED);
    }

    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, body.email))
        .limit(1);

    if (!user) {
        // 더미 해시 검증 중 예외가 발생해도 500으로 새지 않고 항상 401 반환
        await verifyPassword(body.password, DUMMY_PASSWORD_HASH).catch(() => false);
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS);
    }

    const ok = await verifyPassword(body.password, user.passwordHash);
    if (!ok) {
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS);
    }

    await createUserSession(c, user.id);
    const userWorkspaces = await getUserWorkspaces(user.id);

    return c.json({
        data: {
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                avatarUrl: user.avatarUrl,
                locale: user.locale,
                mustChangePassword: user.mustChangePassword
            },
            workspaces: userWorkspaces
        }
    });
});

authRoutes.post('/logout', requireAuth, async (c) => {
    const sessionId = c.get('sessionId');
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    clearSessionCookie(c);
    return c.json({ data: { ok: true } });
});

authRoutes.get('/me', requireAuth, async (c) => {
    const user = c.get('user');
    const userWorkspaces = await getUserWorkspaces(user.id);
    const isWorkspaceAdmin = userWorkspaces.some(
        (ws) => ws.role === 'owner' || ws.role === 'admin'
    );
    return c.json({
        data: {
            user,
            workspaces: userWorkspaces,
            updateInfo: isWorkspaceAdmin ? getAvailableUpdate() : null
        }
    });
});

authRoutes.patch('/me', requireAuth, async (c) => {
    const user = c.get('user');
    const body = updateProfileSchema.parse(await c.req.json());

    const [updated] = await db
        .update(users)
        .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.locale !== undefined ? { locale: body.locale } : {})
        })
        .where(eq(users.id, user.id))
        .returning(USER_PUBLIC_COLUMNS);

    return c.json({ data: { user: updated! } });
});

authRoutes.post('/change-password', requireAuth, passwordActionRateLimit, async (c) => {
    const user = c.get('user');
    const currentSessionId = c.get('sessionId');
    const body = changePasswordSchema.parse(await c.req.json());

    const [dbUser] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    if (!dbUser || !(await verifyPassword(body.currentPassword, dbUser.passwordHash))) {
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS);
    }

    const nextHash = await hashPassword(body.newPassword);
    await db.transaction(async (tx) => {
        await tx
            .update(users)
            .set({ passwordHash: nextHash, mustChangePassword: false })
            .where(eq(users.id, user.id));
        // 현재 세션을 제외한 타 기기 세션 즉시 폐기
        await tx
            .delete(sessions)
            .where(and(eq(sessions.userId, user.id), ne(sessions.id, currentSessionId)));
    });

    return c.json({ data: { ok: true } });
});

// 관리자용 초대 링크(커스텀 코드·다회 사용·만료 설정 지원) 및 1회용 비밀번호 재설정 링크 발급
authRoutes.post('/tokens', requireAuth, async (c) => {
    const actor = c.get('user');
    const body = createAuthTokenSchema.parse(await c.req.json());

    if (!body.workspaceId) {
        throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'workspaceId' });
    }
    if (body.kind === 'password_reset' && !body.targetUserId) {
        throw new AppError(400, ERROR_CODES.VALIDATION, {
            fields: ['workspaceId', 'targetUserId']
        });
    }

    const actorRole = await getMemberRole(body.workspaceId, actor.id);
    if (!actorRole || (actorRole !== 'owner' && actorRole !== 'admin')) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    if (body.kind === 'password_reset') {
        const targetRole = await getMemberRole(body.workspaceId, body.targetUserId!);
        if (!targetRole || (targetRole === 'owner' && actorRole !== 'owner')) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }
    }

    const isInvite = body.kind === 'invite';
    const rawToken = isInvite && body.customCode ? body.customCode : generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + body.expiresInHours * 60 * 60 * 1000);
    const maxUses = isInvite ? (body.maxUses === undefined ? 1 : body.maxUses) : 1;

    if (isInvite && body.customCode) {
        const [existingToken] = await db
            .select({ id: authTokens.id })
            .from(authTokens)
            .where(eq(authTokens.tokenHash, tokenHash))
            .limit(1);
        if (existingToken) {
            throw new AppError(409, ERROR_CODES.CONFLICT);
        }
    }

    const [created] = await db
        .insert(authTokens)
        .values({
            tokenHash,
            kind: body.kind,
            workspaceId: body.workspaceId ?? null,
            targetUserId: body.targetUserId ?? null,
            role: body.role,
            displayCode: isInvite ? rawToken : null,
            maxUses,
            useCount: 0,
            createdBy: actor.id,
            expiresAt
        })
        .returning({ id: authTokens.id });

    if (isInvite) {
        realtimeHub.broadcast(
            body.workspaceId,
            { type: 'workspace.invalidate', scope: 'members' },
            { excludeClientId: c.req.header('x-client-id') }
        );
    }

    const path = isInvite ? `/invite/${rawToken}` : `/reset-password/${rawToken}`;

    return c.json(
        {
            data: {
                id: created!.id,
                kind: body.kind,
                token: rawToken,
                url: `${config.appUrl}${path}`,
                role: body.role,
                maxUses,
                useCount: 0,
                expiresAt: expiresAt.toISOString()
            }
        },
        201
    );
});

authRoutes.get('/tokens/:token', tokenActionRateLimit, async (c) => {
    const rawToken = c.req.param('token');
    const tokenHash = hashToken(rawToken);

    const [record] = await db
        .select({
            kind: authTokens.kind,
            role: authTokens.role,
            maxUses: authTokens.maxUses,
            useCount: authTokens.useCount,
            expiresAt: authTokens.expiresAt,
            workspaceName: workspaces.name
        })
        .from(authTokens)
        .leftJoin(workspaces, eq(authTokens.workspaceId, workspaces.id))
        .where(
            and(
                eq(authTokens.tokenHash, tokenHash),
                isNull(authTokens.usedAt),
                gt(authTokens.expiresAt, new Date()),
                or(isNull(authTokens.maxUses), lt(authTokens.useCount, authTokens.maxUses))
            )
        )
        .limit(1);

    if (!record) {
        throw new AppError(404, ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    }

    return c.json({
        data: {
            kind: record.kind,
            role: record.role,
            workspaceName: record.workspaceName,
            maxUses: record.maxUses,
            useCount: record.useCount,
            expiresAt: record.expiresAt.toISOString()
        }
    });
});

authRoutes.post('/accept-invite', tokenActionRateLimit, async (c) => {
    const body = acceptInviteSchema.parse(await c.req.json());
    const tokenHash = hashToken(body.token);
    const passwordHash = await hashPassword(body.password);

    const result = await db.transaction(async (tx) => {
        // 다회용 초대 링크 동시 수락 시 max_uses 초과를 막기 위해 원자적 증가 + 조건부 used_at 마감
        const [consumed] = await tx
            .update(authTokens)
            .set({
                useCount: sql`${authTokens.useCount} + 1`,
                usedAt: sql`CASE WHEN ${authTokens.maxUses} IS NOT NULL AND ${authTokens.useCount} + 1 >= ${authTokens.maxUses} THEN NOW() ELSE ${authTokens.usedAt} END`
            })
            .where(
                and(
                    eq(authTokens.tokenHash, tokenHash),
                    eq(authTokens.kind, 'invite'),
                    isNull(authTokens.usedAt),
                    gt(authTokens.expiresAt, new Date()),
                    or(isNull(authTokens.maxUses), lt(authTokens.useCount, authTokens.maxUses))
                )
            )
            .returning();

        if (!consumed || !consumed.workspaceId) {
            throw new AppError(400, ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
        }

        const [existing] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, body.email))
            .limit(1);

        if (existing) {
            throw new AppError(409, ERROR_CODES.EMAIL_ALREADY_EXISTS);
        }

        const [createdUser] = await tx
            .insert(users)
            .values({
                email: body.email,
                passwordHash,
                name: body.name,
                locale: 'en',
                mustChangePassword: false
            })
            .returning(USER_PUBLIC_COLUMNS);

        await tx.insert(workspaceMembers).values({
            workspaceId: consumed.workspaceId,
            userId: createdUser!.id,
            role: consumed.role
        });

        return { user: createdUser!, workspaceId: consumed.workspaceId };
    });

    realtimeHub.broadcast(result.workspaceId, { type: 'workspace.invalidate', scope: 'members' });
    await createUserSession(c, result.user.id);
    const userWorkspaces = await getUserWorkspaces(result.user.id);

    return c.json({ data: { user: result.user, workspaces: userWorkspaces } }, 201);
});

authRoutes.post('/reset-password', tokenActionRateLimit, async (c) => {
    const body = resetPasswordSchema.parse(await c.req.json());
    const tokenHash = hashToken(body.token);
    const nextHash = await hashPassword(body.newPassword);

    await db.transaction(async (tx) => {
        const [consumed] = await tx
            .update(authTokens)
            .set({ usedAt: new Date() })
            .where(
                and(
                    eq(authTokens.tokenHash, tokenHash),
                    eq(authTokens.kind, 'password_reset'),
                    isNull(authTokens.usedAt),
                    gt(authTokens.expiresAt, new Date())
                )
            )
            .returning();

        if (!consumed || !consumed.targetUserId) {
            throw new AppError(400, ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
        }

        await tx
            .update(users)
            .set({ passwordHash: nextHash, mustChangePassword: false })
            .where(eq(users.id, consumed.targetUserId));

        await tx.delete(sessions).where(eq(sessions.userId, consumed.targetUserId));
    });

    return c.json({ data: { ok: true } });
});
