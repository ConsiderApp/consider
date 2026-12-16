import { z } from 'zod';
import { ISSUE_STATUSES, type IssuePriority, type IssueStatus } from './constants.js';
import { proseMirrorDocSchema, type ProseMirrorDoc } from './documents.js';

export const createIssueSchema = z.object({
    title: z.string().trim().min(1).max(200),
    descriptionJson: proseMirrorDocSchema.optional(),
    status: z.enum(ISSUE_STATUSES).default('todo'),
    priority: z.number().int().min(0).max(4).default(0),
    assigneeId: z.string().uuid().nullable().optional(),
    cycleId: z.string().uuid().nullable().optional(),
    parentIssueId: z.string().uuid().nullable().optional(),
    labelIds: z.array(z.string().uuid()).max(20).optional()
});

export const updateIssueSchema = z.object({
    version: z.number().int().min(1).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    descriptionJson: proseMirrorDocSchema.optional(),
    status: z.enum(ISSUE_STATUSES).optional(),
    priority: z.number().int().min(0).max(4).optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    cycleId: z.string().uuid().nullable().optional(),
    parentIssueId: z.string().uuid().nullable().optional(),
    sortOrder: z.number().finite().optional(),
    labelIds: z.array(z.string().uuid()).max(20).optional()
});

export const createCommentSchema = z.object({
    bodyText: z.string().trim().min(1).max(10_000)
});

export const createCycleSchema = z.object({
    name: z.string().trim().min(1).max(80),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime()
});

export const createLabelSchema = z.object({
    name: z.string().trim().min(1).max(40),
    color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default('#6B7280')
});

export interface LabelDto {
    id: string;
    name: string;
    color: string;
}

export interface CycleDto {
    id: string;
    name: string;
    startsAt: string;
    endsAt: string;
    totalIssues: number;
    doneIssues: number;
}

export interface IssueSummaryDto {
    id: string;
    workspaceId: string;
    parentIssueId: string | null;
    number: number;
    key: string;
    title: string;
    status: IssueStatus;
    priority: IssuePriority;
    assigneeId: string | null;
    assigneeName: string | null;
    cycleId: string | null;
    sortOrder: number;
    version: number;
    labels: LabelDto[];
    subIssueTotal: number;
    subIssueDone: number;
    createdBy: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface IssueCommentDto {
    id: string;
    authorId: string | null;
    authorName: string | null;
    bodyText: string;
    createdAt: string;
}

export interface IssueActivityDto {
    id: string;
    actorId: string | null;
    actorName: string | null;
    action: string;
    payload: Record<string, unknown>;
    createdAt: string;
}

export interface IssueDetailDto extends IssueSummaryDto {
    descriptionJson: ProseMirrorDoc;
    subIssues: IssueSummaryDto[];
    comments: IssueCommentDto[];
    activities: IssueActivityDto[];
}

export interface NotificationDto {
    id: string;
    kind: 'assigned' | 'mentioned' | 'commented';
    entityType: 'doc' | 'issue';
    entityId: string;
    entityTitle: string;
    entityKey: string | null;
    actorName: string | null;
    readAt: string | null;
    createdAt: string;
}

export interface BacklinkItemDto {
    sourceType: 'doc' | 'issue';
    sourceId: string;
    title: string;
    key: string | null;
    linkKind: 'embed' | 'mention' | 'relation';
}

export interface SearchHitDto {
    entityType: 'doc' | 'issue' | 'user';
    id: string;
    title: string;
    key: string | null;
    status: IssueStatus | null;
    updatedAt: string;
}
