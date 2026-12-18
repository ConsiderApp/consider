import {
    ERROR_CODES,
    factoryResetSchema,
    setupInitSchema,
    updateInstanceSettingsSchema,
    type Locale
} from '@consider/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { config } from '../config.js';
import { db } from '../db/client.js';
import {
    authTokens,
    instanceSettings,
    sessions,
    users,
    workspaceMembers,
    workspaces
} from '../db/schema.js';
import { hashPassword, slugifyWorkspace, verifyPassword } from '../lib/crypto.js';
import {
    clearSessionCookie,
    createUserSession,
    requireAuth,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { createRateLimitMiddleware } from '../middleware/rate-limit.js';
import { realtimeHub } from '../services/realtime.js';
import { clearUploadDirectory } from '../services/storage.js';
import { checkForUpdates, getSystemVersionStatus } from '../services/update-check.js';

export const setupRoutes = new Hono<{ Variables: AuthContextVariables }>();

const setupInitRateLimit = createRateLimitMiddleware('setup-init', 5, 60_000);
const factoryResetRateLimit = createRateLimitMiddleware('factory-reset', 5, 300_000);
const versionCheckRateLimit = createRateLimitMiddleware('version-check', 6, 60_000);

async function requireInstanceAdmin(userId: string): Promise<void> {
    const [adminMembership] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
            and(
                eq(workspaceMembers.userId, userId),
                inArray(workspaceMembers.role, ['owner', 'admin'])
            )
        )
        .limit(1);

    if (!adminMembership) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
}

setupRoutes.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
});

setupRoutes.get('/status', async (c) => {
    const [settings] = await db
        .select()
        .from(instanceSettings)
        .where(eq(instanceSettings.id, 1))
        .limit(1);

    return c.json({
        data: {
            setupCompleted: settings?.setupCompleted ?? false,
            instanceName: settings?.instanceName ?? 'Consider',
            defaultLocale: (settings?.defaultLocale === 'ko' ? 'ko' : 'en') as Locale,
            maxUploadMb: settings?.maxUploadMb ?? config.maxUploadMb
        }
    });
});

// 인스턴스 전역 설정 변경 (관리자 전용: 최대 파일 업로드 크기 등)
setupRoutes.patch('/settings', requireAuth, async (c) => {
    const user = c.get('user');
    const body = updateInstanceSettingsSchema.parse(await c.req.json());

    await requireInstanceAdmin(user.id);

    const [updated] = await db
        .update(instanceSettings)
        .set({
            maxUploadMb: body.maxUploadMb,
            updatedAt: new Date()
        })
        .where(eq(instanceSettings.id, 1))
        .returning({
            maxUploadMb: instanceSettings.maxUploadMb
        });

    return c.json({
        data: {
            maxUploadMb: updated?.maxUploadMb ?? body.maxUploadMb
        }
    });
});

// 현재 버전 및 업데이트 가능 여부 조회 (관리자 전용)
setupRoutes.get('/version', requireAuth, async (c) => {
    const user = c.get('user');
    await requireInstanceAdmin(user.id);
    return c.json({ data: getSystemVersionStatus() });
});

// 수동 업데이트 확인 (관리자 전용, GitHub Releases 즉시 조회)
setupRoutes.post('/version/check', requireAuth, versionCheckRateLimit, async (c) => {
    const user = c.get('user');
    await requireInstanceAdmin(user.id);
    await checkForUpdates();
    return c.json({ data: getSystemVersionStatus() });
});

setupRoutes.post('/init', setupInitRateLimit, async (c) => {
    const body = setupInitSchema.parse(await c.req.json());
    const passwordHash = await hashPassword(body.adminPassword);
    const slug = slugifyWorkspace(body.workspaceName);

    const created = await db.transaction(async (tx) => {
        // 동시 요청에서도 최초 1회만 성공하도록 조건부 UPDATE로 잠금
        const locked = await tx
            .update(instanceSettings)
            .set({
                instanceName: body.instanceName,
                defaultLocale: body.defaultLocale,
                setupCompleted: true,
                updatedAt: new Date()
            })
            .where(and(eq(instanceSettings.id, 1), eq(instanceSettings.setupCompleted, false)))
            .returning({ id: instanceSettings.id });

        if (locked.length === 0) {
            throw new AppError(409, ERROR_CODES.SETUP_ALREADY_COMPLETED);
        }

        const [owner] = await tx
            .insert(users)
            .values({
                email: body.adminEmail,
                passwordHash,
                name: body.adminName,
                locale: body.defaultLocale,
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

        const [workspace] = await tx
            .insert(workspaces)
            .values({
                name: body.workspaceName,
                slug,
                issuePrefix: body.issuePrefix
            })
            .returning({
                id: workspaces.id,
                name: workspaces.name,
                slug: workspaces.slug,
                issuePrefix: workspaces.issuePrefix
            });

        await tx.insert(workspaceMembers).values({
            workspaceId: workspace!.id,
            userId: owner!.id,
            role: 'owner'
        });

        return { owner: owner!, workspace: workspace! };
    });

    await createUserSession(c, created.owner.id);

    return c.json(
        {
            data: {
                user: created.owner,
                workspace: { ...created.workspace, role: 'owner' as const }
            }
        },
        201
    );
});

// 인스턴스 완전 초기화 (관리자 전용: 모든 워크스페이스·계정·데이터·업로드 파일을 삭제하고 초기 설치 마법사로 복귀)
setupRoutes.post('/factory-reset', requireAuth, factoryResetRateLimit, async (c) => {
    const user = c.get('user');
    const body = factoryResetSchema.parse(await c.req.json());

    const [[adminMembership], [account]] = await Promise.all([
        db
            .select({ role: workspaceMembers.role })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.userId, user.id),
                    inArray(workspaceMembers.role, ['owner', 'admin'])
                )
            )
            .limit(1),
        db
            .select({ passwordHash: users.passwordHash })
            .from(users)
            .where(eq(users.id, user.id))
            .limit(1)
    ]);

    if (!adminMembership) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    if (!account) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }
    const validPassword = await verifyPassword(body.password, account.passwordHash);
    if (!validPassword) {
        throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS);
    }

    await db.transaction(async (tx) => {
        await tx.delete(workspaces);
        await tx.delete(authTokens);
        await tx.delete(sessions);
        await tx.delete(users);
        await tx
            .update(instanceSettings)
            .set({
                instanceName: 'Consider',
                defaultLocale: 'en',
                setupCompleted: false,
                maxUploadMb: config.maxUploadMb,
                updatedAt: new Date()
            })
            .where(eq(instanceSettings.id, 1));
    });

    await clearUploadDirectory();
    realtimeHub.notifyInstanceReset();
    clearSessionCookie(c);

    return c.json({ data: { ok: true } });
});
