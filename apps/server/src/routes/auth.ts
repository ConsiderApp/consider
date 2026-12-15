import {
    acceptInviteSchema,
    changePasswordSchema,
    createAuthTokenSchema,
    ERROR_CODES,
    loginSchema,
    resetPasswordSchema,
    updateProfileSchema,
    type WorkspaceRole
} from '@consider/shared';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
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
import { createRateLimitMiddleware } from '../middleware/rate-limit.js';

export const authRoutes = new Hono<{ Variables: AuthContextVariables }>();

const loginRateLimit = createRateLimitMiddleware('auth-login', 10, 60_000);
const tokenActionRateLimit = createRateLimitMiddleware('auth-token', 10, 60_000);

async function getUserWorkspaces(userId: string) {
    return db
        .select({
            id: workspaces.id,
            name: workspaces.name,
            slug: workspaces.slug,
            issuePrefix: workspaces.issuePrefix,
            role: workspaceMembers.role
        })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
        .where(eq(workspaceMembers.userId, userId));
}

authRoutes.post('/login', loginRateLimit, async (c) => {
    const body = loginSchema.parse(await c.req.json());

    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, body.email))
        .limit(1);

    if (!user) {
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
    return c.json({
        data: {
            user,
            workspaces: userWorkspaces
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
        .returning({
            id: users.id,
            email: users.email,
            name: users.name,
            avatarUrl: users.avatarUrl,
            locale: users.locale,
            mustChangePassword: users.mustChangePassword
        });

    return c.json({ data: { user: updated! } });
});

authRoutes.post('/change-password', requireAuth, async (c) => {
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

// 관리자용 1회용 초대 링크 및 비밀번호 재설정 링크 발급
authRoutes.post('/tokens', requireAuth, async (c) => {
    const actor = c.get('user');
    const body = createAuthTokenSchema.parse(await c.req.json());

    if (body.kind === 'invite') {
        if (!body.workspaceId) {
            throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'workspaceId' });
        }
        const [membership] = await db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, body.workspaceId),
                    eq(workspaceMembers.userId, actor.id)
                )
            )
            .limit(1);

        if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }
    } else {
        if (!body.targetUserId || !body.workspaceId) {
            throw new AppError(400, ERROR_CODES.VALIDATION, {
                fields: ['workspaceId', 'targetUserId']
            });
        }
        const [actorMembership] = await db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, body.workspaceId),
                    eq(workspaceMembers.userId, actor.id)
                )
            )
            .limit(1);

        const [targetMembership] = await db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, body.workspaceId),
                    eq(workspaceMembers.userId, body.targetUserId)
                )
            )
            .limit(1);

        const actorRole = actorMembership?.role as WorkspaceRole | undefined;
        const targetRole = targetMembership?.role as WorkspaceRole | undefined;

        if (!actorRole || !targetRole || (actorRole !== 'owner' && actorRole !== 'admin')) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }
        if (targetRole === 'owner' && actorRole !== 'owner') {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + body.expiresInHours * 60 * 60 * 1000);

    await db.insert(authTokens).values({
        tokenHash,
        kind: body.kind,
        workspaceId: body.workspaceId ?? null,
        targetUserId: body.targetUserId ?? null,
        role: body.role,
        createdBy: actor.id,
        expiresAt
    });

    const path = body.kind === 'invite' ? `/invite/${rawToken}` : `/reset-password/${rawToken}`;

    return c.json(
        {
            data: {
                kind: body.kind,
                token: rawToken,
                url: `${config.appUrl}${path}`,
                expiresAt: expiresAt.toISOString()
            }
        },
        201
    );
});

authRoutes.get('/tokens/:token', async (c) => {
    const rawToken = c.req.param('token');
    const tokenHash = hashToken(rawToken);

    const [record] = await db
        .select({
            kind: authTokens.kind,
            role: authTokens.role,
            expiresAt: authTokens.expiresAt,
            workspaceName: workspaces.name
        })
        .from(authTokens)
        .leftJoin(workspaces, eq(authTokens.workspaceId, workspaces.id))
        .where(
            and(
                eq(authTokens.tokenHash, tokenHash),
                isNull(authTokens.usedAt),
                gt(authTokens.expiresAt, new Date())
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
            expiresAt: record.expiresAt.toISOString()
        }
    });
});

authRoutes.post('/accept-invite', tokenActionRateLimit, async (c) => {
    const body = acceptInviteSchema.parse(await c.req.json());
    const tokenHash = hashToken(body.token);
    const passwordHash = await hashPassword(body.password);

    const result = await db.transaction(async (tx) => {
        const [consumed] = await tx
            .update(authTokens)
            .set({ usedAt: new Date() })
            .where(
                and(
                    eq(authTokens.tokenHash, tokenHash),
                    eq(authTokens.kind, 'invite'),
                    isNull(authTokens.usedAt),
                    gt(authTokens.expiresAt, new Date())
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
            .returning({
                id: users.id,
                email: users.email,
                name: users.name,
                avatarUrl: users.avatarUrl,
                locale: users.locale,
                mustChangePassword: users.mustChangePassword
            });

        await tx.insert(workspaceMembers).values({
            workspaceId: consumed.workspaceId,
            userId: createdUser!.id,
            role: consumed.role
        });

        return createdUser!;
    });

    await createUserSession(c, result.id);
    const userWorkspaces = await getUserWorkspaces(result.id);

    return c.json({ data: { user: result, workspaces: userWorkspaces } }, 201);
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
