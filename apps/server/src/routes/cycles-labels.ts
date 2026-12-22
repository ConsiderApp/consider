import { createCycleSchema, createLabelSchema, ERROR_CODES } from '@consider/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { cycles, issues, labels } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';

export const cycleRoutes = new Hono<{ Variables: AuthContextVariables }>();
cycleRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

cycleRoutes.get('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const [cycleRows, issueRows] = await Promise.all([
        db
            .select()
            .from(cycles)
            .where(eq(cycles.workspaceId, workspaceId))
            .orderBy(desc(cycles.startsAt)),
        db
            .select({ cycleId: issues.cycleId, status: issues.status })
            .from(issues)
            .where(eq(issues.workspaceId, workspaceId))
    ]);

    const stats = new Map<string, { total: number; done: number }>();
    for (const row of issueRows) {
        if (!row.cycleId) {
            continue;
        }
        const s = stats.get(row.cycleId) ?? { total: 0, done: 0 };
        s.total += 1;
        if (row.status === 'done') {
            s.done += 1;
        }
        stats.set(row.cycleId, s);
    }

    return c.json({
        data: cycleRows.map((cy) => {
            const s = stats.get(cy.id) ?? { total: 0, done: 0 };
            return {
                id: cy.id,
                name: cy.name,
                startsAt: cy.startsAt.toISOString(),
                endsAt: cy.endsAt.toISOString(),
                totalIssues: s.total,
                doneIssues: s.done
            };
        })
    });
});

cycleRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = createCycleSchema.parse(await c.req.json());

    const [created] = await db
        .insert(cycles)
        .values({
            workspaceId,
            name: body.name,
            startsAt: new Date(body.startsAt),
            endsAt: new Date(body.endsAt)
        })
        .returning();

    return c.json(
        {
            data: {
                id: created!.id,
                name: created!.name,
                startsAt: created!.startsAt.toISOString(),
                endsAt: created!.endsAt.toISOString(),
                totalIssues: 0,
                doneIssues: 0
            }
        },
        201
    );
});

cycleRoutes.delete('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const id = c.req.param('id');
    await db.delete(cycles).where(and(eq(cycles.id, id), eq(cycles.workspaceId, workspaceId)));
    return c.json({ data: { ok: true } });
});

export const labelRoutes = new Hono<{ Variables: AuthContextVariables }>();
labelRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

labelRoutes.get('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const rows = await db
        .select({ id: labels.id, name: labels.name, color: labels.color })
        .from(labels)
        .where(eq(labels.workspaceId, workspaceId))
        .orderBy(asc(labels.name));
    return c.json({ data: rows });
});

labelRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const body = createLabelSchema.parse(await c.req.json());

    const [existing] = await db
        .select({ id: labels.id })
        .from(labels)
        .where(and(eq(labels.workspaceId, workspaceId), eq(labels.name, body.name)))
        .limit(1);

    if (existing) {
        throw new AppError(409, ERROR_CODES.CONFLICT);
    }

    const [created] = await db
        .insert(labels)
        .values({ workspaceId, name: body.name, color: body.color })
        .returning({ id: labels.id, name: labels.name, color: labels.color });

    return c.json({ data: created! }, 201);
});

labelRoutes.delete('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const id = c.req.param('id');
    await db.delete(labels).where(and(eq(labels.id, id), eq(labels.workspaceId, workspaceId)));
    return c.json({ data: { ok: true } });
});
