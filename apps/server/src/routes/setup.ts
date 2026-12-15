import { ERROR_CODES, setupInitSchema, type Locale } from '@consider/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { instanceSettings, users, workspaceMembers, workspaces } from '../db/schema.js';
import { hashPassword, slugifyWorkspace } from '../lib/crypto.js';
import { createUserSession } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';

export const setupRoutes = new Hono();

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
            defaultLocale: (settings?.defaultLocale === 'ko' ? 'ko' : 'en') as Locale
        }
    });
});

setupRoutes.post('/init', async (c) => {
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
