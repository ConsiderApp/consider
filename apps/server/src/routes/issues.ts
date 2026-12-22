import {
    createCommentSchema,
    createIssueSchema,
    ERROR_CODES,
    extractPlainText,
    updateIssueSchema,
    type IssuePriority,
    type IssueStatus,
    type IssueSummaryDto,
    type LabelDto,
    type ProseMirrorDoc
} from '@consider/shared';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import {
    comments,
    cycles,
    issueActivities,
    issueLabels,
    issues,
    labels,
    notifications,
    users,
    workspaceMembers,
    workspaces
} from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { syncEntityLinks } from '../services/doc-links.js';
import { realtimeHub } from '../services/realtime.js';

export const issueRoutes = new Hono<{ Variables: AuthContextVariables }>();

issueRoutes.use('*', requireAuth, requireWorkspaceRole(['owner', 'admin', 'member'], 'ws'));

const EMPTY_DOC: ProseMirrorDoc = {
    type: 'doc',
    content: [{ type: 'paragraph' }]
};

type IssueRow = typeof issues.$inferSelect;
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function assertWorkspaceAssigneeAndCycle(
    tx: DbTx,
    workspaceId: string,
    assigneeId?: string | null,
    cycleId?: string | null
): Promise<void> {
    if (assigneeId) {
        const [member] = await tx
            .select({ userId: workspaceMembers.userId })
            .from(workspaceMembers)
            .where(
                and(
                    eq(workspaceMembers.workspaceId, workspaceId),
                    eq(workspaceMembers.userId, assigneeId)
                )
            )
            .limit(1);
        if (!member) {
            throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'assigneeId' });
        }
    }
    if (cycleId) {
        const [cycle] = await tx
            .select({ id: cycles.id })
            .from(cycles)
            .where(and(eq(cycles.id, cycleId), eq(cycles.workspaceId, workspaceId)))
            .limit(1);
        if (!cycle) {
            throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'cycleId' });
        }
    }
}

async function attachValidLabels(
    tx: DbTx,
    workspaceId: string,
    issueId: string,
    labelIds: string[]
): Promise<void> {
    if (labelIds.length === 0) return;
    const validLabels = await tx
        .select({ id: labels.id })
        .from(labels)
        .where(and(eq(labels.workspaceId, workspaceId), inArray(labels.id, labelIds)));
    if (validLabels.length > 0) {
        await tx
            .insert(issueLabels)
            .values(validLabels.map((l) => ({ issueId, labelId: l.id })));
    }
}

const TRACKED_ISSUE_FIELDS = [
    { key: 'title', action: 'title' },
    { key: 'status', action: 'status' },
    { key: 'priority', action: 'priority' },
    { key: 'assigneeId', action: 'assignee' },
    { key: 'cycleId', action: 'cycle' }
] as const;

async function hydrateIssueSummaries(
    workspaceId: string,
    rows: IssueRow[]
): Promise<IssueSummaryDto[]> {
    if (rows.length === 0) {
        return [];
    }

    const [ws] = await db
        .select({ issuePrefix: workspaces.issuePrefix })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1);
    const prefix = ws?.issuePrefix ?? 'CON';

    const issueIds = rows.map((r) => r.id);
    const assigneeIds = [...new Set(rows.map((r) => r.assigneeId).filter(Boolean))] as string[];

    const [assigneeRows, labelLinkRows, childRows] = await Promise.all([
        assigneeIds.length > 0
            ? db
                  .select({ id: users.id, name: users.name })
                  .from(users)
                  .where(inArray(users.id, assigneeIds))
            : Promise.resolve([]),
        db
            .select({
                issueId: issueLabels.issueId,
                id: labels.id,
                name: labels.name,
                color: labels.color
            })
            .from(issueLabels)
            .innerJoin(labels, eq(issueLabels.labelId, labels.id))
            .where(inArray(issueLabels.issueId, issueIds)),
        db
            .select({ parentIssueId: issues.parentIssueId, status: issues.status })
            .from(issues)
            .where(inArray(issues.parentIssueId, issueIds))
    ]);

    const assigneeMap = new Map(assigneeRows.map((u) => [u.id, u.name]));
    const labelsMap = new Map<string, LabelDto[]>();
    for (const row of labelLinkRows) {
        const list = labelsMap.get(row.issueId) ?? [];
        list.push({ id: row.id, name: row.name, color: row.color });
        labelsMap.set(row.issueId, list);
    }

    const subStats = new Map<string, { total: number; done: number }>();
    for (const child of childRows) {
        if (!child.parentIssueId) {
            continue;
        }
        const stat = subStats.get(child.parentIssueId) ?? { total: 0, done: 0 };
        stat.total += 1;
        if (child.status === 'done') {
            stat.done += 1;
        }
        subStats.set(child.parentIssueId, stat);
    }

    return rows.map((row) => {
        const stat = subStats.get(row.id) ?? { total: 0, done: 0 };
        return {
            id: row.id,
            workspaceId: row.workspaceId,
            parentIssueId: row.parentIssueId,
            number: row.number,
            key: `${prefix}-${row.number}`,
            title: row.title,
            status: row.status as IssueStatus,
            priority: row.priority as IssuePriority,
            assigneeId: row.assigneeId,
            assigneeName: row.assigneeId ? (assigneeMap.get(row.assigneeId) ?? null) : null,
            cycleId: row.cycleId,
            sortOrder: row.sortOrder,
            version: row.version,
            labels: labelsMap.get(row.id) ?? [],
            subIssueTotal: stat.total,
            subIssueDone: stat.done,
            createdBy: row.createdBy,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString()
        };
    });
}

issueRoutes.get('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const status = c.req.query('status');
    const priority = c.req.query('priority');
    const assigneeId = c.req.query('assigneeId');
    const cycleId = c.req.query('cycleId');
    const labelId = c.req.query('labelId');
    const parent = c.req.query('parentIssueId');
    const q = c.req.query('q')?.trim();

    const conditions = [eq(issues.workspaceId, workspaceId)];

    if (status) {
        conditions.push(eq(issues.status, status));
    }
    if (priority !== undefined && priority !== '') {
        const pNum = Number(priority);
        if (!Number.isNaN(pNum)) {
            conditions.push(eq(issues.priority, pNum));
        }
    }
    if (assigneeId) {
        conditions.push(eq(issues.assigneeId, assigneeId));
    }
    if (cycleId) {
        conditions.push(eq(issues.cycleId, cycleId));
    }
    if (parent === 'root') {
        conditions.push(isNull(issues.parentIssueId));
    } else if (parent) {
        conditions.push(eq(issues.parentIssueId, parent));
    }
    if (q) {
        const numMatch = /(\d+)$/.exec(q);
        const likePattern = `%${q}%`;
        if (numMatch?.[1]) {
            conditions.push(
                or(
                    ilike(issues.title, likePattern),
                    ilike(issues.searchText, likePattern),
                    eq(issues.number, Number(numMatch[1]))
                )!
            );
        } else {
            conditions.push(
                or(ilike(issues.title, likePattern), ilike(issues.searchText, likePattern))!
            );
        }
    }

    if (labelId) {
        const tagged = await db
            .select({ issueId: issueLabels.issueId })
            .from(issueLabels)
            .where(eq(issueLabels.labelId, labelId));
        if (tagged.length === 0) {
            return c.json({ data: [] });
        }
        conditions.push(inArray(issues.id, tagged.map((t) => t.issueId)));
    }

    const rows = await db
        .select()
        .from(issues)
        .where(and(...conditions))
        .orderBy(asc(issues.sortOrder), desc(issues.number))
        .limit(200);

    const hydrated = await hydrateIssueSummaries(workspaceId, rows);
    return c.json({ data: hydrated });
});

issueRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueCreate) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const user = c.get('user');
    const body = createIssueSchema.parse(await c.req.json());

    const descriptionJson = body.descriptionJson ?? EMPTY_DOC;
    const searchText = extractPlainText(descriptionJson);

    const createdRow = await db.transaction(async (tx) => {
        await assertWorkspaceAssigneeAndCycle(tx, workspaceId, body.assigneeId, body.cycleId);
        // 1단계 서브이슈 제약 검증: 부모 이슈가 존재하고 부모 자체가 서브이슈가 아니어야 함
        if (body.parentIssueId) {
            const [parentRow] = await tx
                .select({ id: issues.id, parentIssueId: issues.parentIssueId })
                .from(issues)
                .where(and(eq(issues.id, body.parentIssueId), eq(issues.workspaceId, workspaceId)))
                .limit(1);

            if (!parentRow) {
                throw new AppError(404, ERROR_CODES.NOT_FOUND);
            }
            if (parentRow.parentIssueId !== null) {
                throw new AppError(400, ERROR_CODES.VALIDATION, { reason: 'nested_subissue' });
            }
        }

        // 원자적 이슈 번호 채번 (동시 생성 시 중복 방지)
        const [wsUpdated] = await tx
            .update(workspaces)
            .set({ nextIssueNumber: sql`${workspaces.nextIssueNumber} + 1` })
            .where(eq(workspaces.id, workspaceId))
            .returning({ nextIssueNumber: workspaces.nextIssueNumber });

        const number = wsUpdated!.nextIssueNumber;

        const [lastInStatus] = await tx
            .select({ sortOrder: issues.sortOrder })
            .from(issues)
            .where(and(eq(issues.workspaceId, workspaceId), eq(issues.status, body.status)))
            .orderBy(desc(issues.sortOrder))
            .limit(1);

        const sortOrder = (lastInStatus?.sortOrder ?? 0) + 1000;

        const [inserted] = await tx
            .insert(issues)
            .values({
                workspaceId,
                parentIssueId: body.parentIssueId ?? null,
                number,
                title: body.title,
                descriptionJson,
                searchText,
                status: body.status,
                priority: body.priority,
                assigneeId: body.assigneeId ?? null,
                cycleId: body.cycleId ?? null,
                sortOrder,
                version: 1,
                createdBy: user.id
            })
            .returning();

        if (body.labelIds) {
            await attachValidLabels(tx, workspaceId, inserted!.id, body.labelIds);
        }

        await syncEntityLinks(tx, workspaceId, 'issue', inserted!.id, descriptionJson);

        if (inserted!.assigneeId && inserted!.assigneeId !== user.id) {
            await tx.insert(notifications).values({
                workspaceId,
                userId: inserted!.assigneeId,
                actorId: user.id,
                kind: 'assigned',
                entityType: 'issue',
                entityId: inserted!.id
            });
        }

        return inserted!;
    });

    const [summary] = await hydrateIssueSummaries(workspaceId, [createdRow]);
    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'issues', entityId: createdRow.id },
        { excludeClientId: c.req.header('x-client-id') }
    );
    if (createdRow.assigneeId && createdRow.assigneeId !== user.id) {
        realtimeHub.broadcast(
            workspaceId,
            { type: 'notification.created', userId: createdRow.assigneeId },
            { onlyUserIds: new Set([createdRow.assigneeId]) }
        );
    }
    return c.json({ data: summary! }, 201);
});

issueRoutes.get('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueView) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const issueId = c.req.param('id');

    const [row] = await db
        .select()
        .from(issues)
        .where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)))
        .limit(1);

    if (!row) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const [summaries, subRows, commentRows, activityRows] = await Promise.all([
        hydrateIssueSummaries(workspaceId, [row]),
        db
            .select()
            .from(issues)
            .where(and(eq(issues.workspaceId, workspaceId), eq(issues.parentIssueId, issueId)))
            .orderBy(asc(issues.sortOrder), asc(issues.number)),
        db
            .select({
                id: comments.id,
                authorId: comments.authorId,
                authorName: users.name,
                bodyJson: comments.bodyJson,
                createdAt: comments.createdAt
            })
            .from(comments)
            .leftJoin(users, eq(comments.authorId, users.id))
            .where(eq(comments.issueId, issueId))
            .orderBy(asc(comments.createdAt)),
        db
            .select({
                id: issueActivities.id,
                actorId: issueActivities.actorId,
                actorName: users.name,
                action: issueActivities.action,
                payload: issueActivities.payload,
                createdAt: issueActivities.createdAt
            })
            .from(issueActivities)
            .leftJoin(users, eq(issueActivities.actorId, users.id))
            .where(eq(issueActivities.issueId, issueId))
            .orderBy(asc(issueActivities.createdAt))
    ]);

    const subIssues = await hydrateIssueSummaries(workspaceId, subRows);

    return c.json({
        data: {
            ...summaries[0]!,
            descriptionJson: row.descriptionJson,
            subIssues,
            comments: commentRows.map((cm) => ({
                id: cm.id,
                authorId: cm.authorId,
                authorName: cm.authorName,
                bodyText:
                    typeof (cm.bodyJson as { text?: unknown })?.text === 'string'
                        ? (cm.bodyJson as { text: string }).text
                        : extractPlainText(cm.bodyJson),
                createdAt: cm.createdAt.toISOString()
            })),
            activities: activityRows.map((act) => ({
                id: act.id,
                actorId: act.actorId,
                actorName: act.actorName,
                action: act.action,
                payload: (act.payload ?? {}) as Record<string, unknown>,
                createdAt: act.createdAt.toISOString()
            }))
        }
    });
});

issueRoutes.patch('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const issueId = c.req.param('id');
    const user = c.get('user');
    const body = updateIssueSchema.parse(await c.req.json());

    const updatedRow = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select()
            .from(issues)
            .where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)))
            .limit(1);

        if (!existing) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        if (body.version !== undefined && existing.version !== body.version) {
            throw new AppError(409, ERROR_CODES.CONFLICT, { serverVersion: existing.version });
        }

        await assertWorkspaceAssigneeAndCycle(
            tx,
            workspaceId,
            body.assigneeId !== undefined ? body.assigneeId : undefined,
            body.cycleId !== undefined ? body.cycleId : undefined
        );

        if (body.parentIssueId !== undefined && body.parentIssueId !== existing.parentIssueId) {
            if (body.parentIssueId === issueId) {
                throw new AppError(400, ERROR_CODES.VALIDATION, { reason: 'self_parent' });
            }
            if (body.parentIssueId !== null) {
                const [parentRow] = await tx
                    .select({ id: issues.id, parentIssueId: issues.parentIssueId })
                    .from(issues)
                    .where(
                        and(eq(issues.id, body.parentIssueId), eq(issues.workspaceId, workspaceId))
                    )
                    .limit(1);

                if (!parentRow || parentRow.parentIssueId !== null) {
                    throw new AppError(400, ERROR_CODES.VALIDATION, { reason: 'nested_subissue' });
                }

                const ownChildren = await tx
                    .select({ id: issues.id })
                    .from(issues)
                    .where(eq(issues.parentIssueId, issueId))
                    .limit(1);

                if (ownChildren.length > 0) {
                    throw new AppError(400, ERROR_CODES.VALIDATION, { reason: 'has_children' });
                }
            }
        }

        const patch: Record<string, unknown> = {
            version: existing.version + 1,
            updatedAt: new Date()
        };
        const activitiesToLog: Array<{ action: string; payload: Record<string, unknown> }> = [];

        for (const { key, action } of TRACKED_ISSUE_FIELDS) {
            if (body[key] !== undefined && body[key] !== existing[key]) {
                patch[key] = body[key];
                activitiesToLog.push({
                    action,
                    payload: { from: existing[key], to: body[key] }
                });
            }
        }
        if (body.parentIssueId !== undefined) {
            patch.parentIssueId = body.parentIssueId;
        }
        if (body.sortOrder !== undefined) {
            patch.sortOrder = body.sortOrder;
        }
        if (body.descriptionJson !== undefined) {
            patch.descriptionJson = body.descriptionJson;
            patch.searchText = extractPlainText(body.descriptionJson);
        }

        const [saved] = await tx
            .update(issues)
            .set(patch)
            .where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)))
            .returning();

        if (body.labelIds !== undefined) {
            await tx.delete(issueLabels).where(eq(issueLabels.issueId, issueId));
            await attachValidLabels(tx, workspaceId, issueId, body.labelIds);
        }

        if (body.descriptionJson !== undefined) {
            await syncEntityLinks(tx, workspaceId, 'issue', issueId, body.descriptionJson);
        }

        if (activitiesToLog.length > 0) {
            await tx.insert(issueActivities).values(
                activitiesToLog.map((act) => ({
                    issueId,
                    actorId: user.id,
                    action: act.action,
                    payload: act.payload
                }))
            );
        }

        if (
            body.assigneeId &&
            body.assigneeId !== existing.assigneeId &&
            body.assigneeId !== user.id
        ) {
            await tx.insert(notifications).values({
                workspaceId,
                userId: body.assigneeId,
                actorId: user.id,
                kind: 'assigned',
                entityType: 'issue',
                entityId: issueId
            });
        }

        return saved!;
    });

    const [summary] = await hydrateIssueSummaries(workspaceId, [updatedRow]);
    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'issues', entityId: updatedRow.id },
        { excludeClientId: c.req.header('x-client-id') }
    );
    if (body.assigneeId && body.assigneeId !== user.id) {
        realtimeHub.broadcast(
            workspaceId,
            { type: 'notification.created', userId: body.assigneeId },
            { onlyUserIds: new Set([body.assigneeId]) }
        );
    }
    return c.json({ data: summary! });
});

issueRoutes.delete('/:id', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueDelete) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const issueId = c.req.param('id');
    const user = c.get('user');
    const role = c.get('workspaceRole')!;

    const [existing] = await db
        .select({ id: issues.id, createdBy: issues.createdBy })
        .from(issues)
        .where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)))
        .limit(1);

    if (!existing) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    // RBAC: Member는 본인 생성 이슈만 삭제 가능
    if (role === 'member' && existing.createdBy !== user.id) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    await db.delete(issues).where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)));
    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'issues', entityId: issueId },
        { excludeClientId: c.req.header('x-client-id') }
    );
    return c.json({ data: { ok: true } });
});

issueRoutes.post('/:id/comments', async (c) => {
    const workspaceId = c.req.param('ws')!;
    if (!c.get('workspacePermissions')?.issueEdit) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    const issueId = c.req.param('id');
    const user = c.get('user');
    const body = createCommentSchema.parse(await c.req.json());

    const [issue] = await db
        .select({ id: issues.id, createdBy: issues.createdBy, assigneeId: issues.assigneeId })
        .from(issues)
        .where(and(eq(issues.id, issueId), eq(issues.workspaceId, workspaceId)))
        .limit(1);

    if (!issue) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    const created = await db.transaction(async (tx) => {
        const [cm] = await tx
            .insert(comments)
            .values({
                issueId,
                authorId: user.id,
                bodyJson: { text: body.bodyText }
            })
            .returning();

        const recipients = new Set<string>();
        if (issue.createdBy && issue.createdBy !== user.id) {
            recipients.add(issue.createdBy);
        }
        if (issue.assigneeId && issue.assigneeId !== user.id) {
            recipients.add(issue.assigneeId);
        }

        if (recipients.size > 0) {
            await tx.insert(notifications).values(
                [...recipients].map((uid) => ({
                    workspaceId,
                    userId: uid,
                    actorId: user.id,
                    kind: 'commented',
                    entityType: 'issue',
                    entityId: issueId
                }))
            );
        }

        return cm!;
    });

    realtimeHub.broadcast(
        workspaceId,
        { type: 'workspace.invalidate', scope: 'issues', entityId: issueId },
        { excludeClientId: c.req.header('x-client-id') }
    );
    for (const uid of [issue.createdBy, issue.assigneeId]) {
        if (uid && uid !== user.id) {
            realtimeHub.broadcast(
                workspaceId,
                { type: 'notification.created', userId: uid },
                { onlyUserIds: new Set([uid]) }
            );
        }
    }

    return c.json(
        {
            data: {
                id: created.id,
                authorId: user.id,
                authorName: user.name,
                bodyText: body.bodyText,
                createdAt: created.createdAt.toISOString()
            }
        },
        201
    );
});
