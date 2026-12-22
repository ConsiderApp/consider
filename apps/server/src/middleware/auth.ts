import {
    ERROR_CODES,
    resolveMemberPermissions,
    type Locale,
    type MemberPermissions,
    type SessionUserDto,
    type WorkspaceRole
} from '@consider/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { sessions, users, workspaceMembers } from '../db/schema.js';
import { generateOpaqueToken, hashToken } from '../lib/crypto.js';
import { AppError } from './error-handler.js';

export interface AuthContextVariables {
    user: SessionUserDto;
    sessionId: string;
    workspaceRole?: WorkspaceRole;
    workspacePermissions?: MemberPermissions;
}

export async function createUserSession(c: Context, userId: string): Promise<string> {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);

    const [created] = await db
        .insert(sessions)
        .values({ tokenHash, userId, expiresAt })
        .returning({ id: sessions.id });

    setCookie(c, config.sessionCookieName, rawToken, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: config.isHttps,
        path: '/',
        expires: expiresAt
    });

    return created!.id;
}

export function clearSessionCookie(c: Context): void {
    deleteCookie(c, config.sessionCookieName, { path: '/' });
}

export const requireAuth: MiddlewareHandler<{ Variables: AuthContextVariables }> = async (
    c,
    next
) => {
    const rawToken = getCookie(c, config.sessionCookieName);
    if (!rawToken) {
        throw new AppError(401, ERROR_CODES.UNAUTHORIZED);
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const rows = await db
        .select({
            sessionId: sessions.id,
            expiresAt: sessions.expiresAt,
            user: {
                id: users.id,
                email: users.email,
                name: users.name,
                avatarUrl: users.avatarUrl,
                locale: users.locale,
                mustChangePassword: users.mustChangePassword
            }
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
        .limit(1);

    const match = rows[0];
    if (!match) {
        clearSessionCookie(c);
        throw new AppError(401, ERROR_CODES.UNAUTHORIZED);
    }

    // 슬라이딩 만료 갱신 (남은 기간이 절반 미만일 때만 쓰기 수행해 DB 부하 최소화)
    const halfTtlMs = (config.sessionTtlDays * 24 * 60 * 60 * 1000) / 2;
    if (match.expiresAt.getTime() - now.getTime() < halfTtlMs) {
        const nextExpiresAt = new Date(now.getTime() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
        await db.update(sessions).set({ expiresAt: nextExpiresAt }).where(eq(sessions.id, match.sessionId));
    }

    c.set('sessionId', match.sessionId);
    c.set('user', {
        ...match.user,
        locale: (match.user.locale === 'ko' ? 'ko' : 'en') as Locale
    });

    return next();
};

export function requireWorkspaceRole(
    allowedRoles: readonly WorkspaceRole[],
    paramName = 'id'
): MiddlewareHandler<{ Variables: AuthContextVariables }> {
    return async (c, next) => {
        const user = c.get('user');
        const workspaceId = c.req.param(paramName);
        if (!workspaceId) {
            throw new AppError(400, ERROR_CODES.VALIDATION);
        }

        const [membership] = await db
            .select({
                role: workspaceMembers.role,
                permissions: workspaceMembers.permissions
            })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, user.id)
                )
            )
            .limit(1);

        if (!membership) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }

        const role = membership.role as WorkspaceRole;
        if (!allowedRoles.includes(role)) {
            throw new AppError(403, ERROR_CODES.FORBIDDEN);
        }

        c.set('workspaceRole', role);
        c.set('workspacePermissions', resolveMemberPermissions(role, membership.permissions));
        return next();
    };
}
