import { z } from 'zod';
import { AUTH_TOKEN_KINDS, LOCALES, WORKSPACE_ROLES, type WorkspaceRole } from './constants.js';
import { proseMirrorDocSchema, type ProseMirrorDoc } from './documents.js';

const emailField = z.string().trim().toLowerCase().email().max(255);
const passwordField = z.string().min(8).max(128);
const nameField = z.string().trim().min(1).max(80);
const issuePrefixField = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,7}$/);

export const setupInitSchema = z.object({
    instanceName: z.string().trim().min(1).max(80),
    defaultLocale: z.enum(LOCALES),
    workspaceName: z.string().trim().min(1).max(80),
    issuePrefix: issuePrefixField,
    adminName: nameField,
    adminEmail: emailField,
    adminPassword: passwordField
});

export const loginSchema = z.object({
    email: emailField,
    password: z.string().min(1).max(128)
});

export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordField
});

export const updateProfileSchema = z.object({
    name: nameField.optional(),
    locale: z.enum(LOCALES).optional()
});

export const createMemberUserSchema = z.object({
    name: nameField,
    email: emailField,
    password: passwordField,
    role: z.enum(['admin', 'member']),
    mustChangePassword: z.boolean().default(true)
});

export const createAuthTokenSchema = z.object({
    kind: z.enum(AUTH_TOKEN_KINDS),
    workspaceId: z.string().uuid().optional(),
    targetUserId: z.string().uuid().optional(),
    role: z.enum(['admin', 'member']).default('member'),
    expiresInHours: z.number().int().min(1).max(24 * 365).default(24 * 7),
    customCode: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9][a-z0-9_-]{2,39}$/)
        .optional(),
    maxUses: z.number().int().min(1).max(1000).nullable().optional()
});

export const acceptInviteSchema = z.object({
    token: z.string().trim().min(3).max(256),
    name: nameField,
    email: emailField,
    password: passwordField
});

export const resetPasswordSchema = z.object({
    token: z.string().min(16).max(256),
    newPassword: passwordField
});

export const createWorkspaceSchema = z.object({
    name: z.string().trim().min(1).max(80),
    issuePrefix: issuePrefixField
});

export const updateWorkspaceSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    issuePrefix: issuePrefixField.optional()
});

export const resetWorkspaceSchema = z.object({
    password: z.string().min(1).max(128),
    confirmName: z.string().trim().min(1).max(80)
});

export const factoryResetSchema = z.object({
    password: z.string().min(1).max(128),
    confirmPhrase: z.literal('RESET')
});

export const updateInstanceSettingsSchema = z.object({
    maxUploadMb: z.number().int().min(1).max(100)
});

export const memberPermissionsSchema = z.object({
    docView: z.boolean().default(true),
    docCreate: z.boolean().default(true),
    docEdit: z.boolean().default(true),
    docDelete: z.boolean().default(true),
    issueView: z.boolean().default(true),
    issueCreate: z.boolean().default(true),
    issueEdit: z.boolean().default(true),
    issueDelete: z.boolean().default(true)
});

export type MemberPermissions = z.infer<typeof memberPermissionsSchema>;

export const DEFAULT_MEMBER_PERMISSIONS: MemberPermissions = {
    docView: true,
    docCreate: true,
    docEdit: true,
    docDelete: true,
    issueView: true,
    issueCreate: true,
    issueEdit: true,
    issueDelete: true
};

export function resolveMemberPermissions(role: WorkspaceRole, raw: unknown): MemberPermissions {
    if (role === 'owner' || role === 'admin') {
        return { ...DEFAULT_MEMBER_PERMISSIONS };
    }
    const parsed = memberPermissionsSchema.safeParse(raw ?? {});
    return parsed.success ? parsed.data : { ...DEFAULT_MEMBER_PERMISSIONS };
}

export interface WorkspaceMemberDto {
    userId: string;
    email: string;
    name: string;
    avatarUrl: string | null;
    role: (typeof WORKSPACE_ROLES)[number];
    permissions?: MemberPermissions;
    mustChangePassword: boolean;
    joinedAt: string;
}

export interface SessionUserDto {
    id: string;
    email: string;
    name: string;
    avatarUrl: string | null;
    locale: (typeof LOCALES)[number];
    mustChangePassword: boolean;
}

export interface WorkspaceSummaryDto {
    id: string;
    name: string;
    slug: string;
    issuePrefix: string;
    role: (typeof WORKSPACE_ROLES)[number];
    permissions?: MemberPermissions;
}

export interface UpdateInfoDto {
    currentVersion: string;
    latestVersion: string;
    releaseUrl: string;
}

export interface InviteLinkDto {
    id: string;
    code: string | null;
    url: string | null;
    role: 'admin' | 'member';
    maxUses: number | null;
    useCount: number;
    remainingUses: number | null;
    expiresAt: string;
    isExpired: boolean;
    isExhausted: boolean;
    createdByName: string | null;
    createdAt: string;
}

export interface SystemVersionDto {
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    releaseUrl: string;
    changelogUrl: string;
    repoUrl: string;
    checkedAt: string | null;
    checkEnabled: boolean;
}

export const createMessageSchema = z.object({
    recipientId: z.string().uuid().nullable().optional(),
    body: z.string().trim().min(1).max(4000)
});

export const docPresenceSchema = z.object({
    cursorX: z.number().finite().nullable().optional(),
    cursorY: z.number().finite().nullable().optional(),
    isTyping: z.boolean().optional(),
    leaving: z.boolean().optional()
});

export const docLiveUpdateSchema = z.object({
    title: z.string().max(200),
    contentJson: proseMirrorDocSchema,
    cursorX: z.number().finite().nullable().optional(),
    cursorY: z.number().finite().nullable().optional()
});

export const docMentionSchema = z.object({
    userId: z.string().uuid()
});

export interface DocPresenceUserDto {
    userId: string;
    name: string;
    color: string;
    cursorX: number | null;
    cursorY: number | null;
    isTyping: boolean;
    updatedAt: number;
}

export interface MessageDto {
    id: string;
    workspaceId: string;
    senderId: string;
    senderName: string;
    recipientId: string | null;
    body: string;
    createdAt: string;
}

export type WorkspaceRealtimeEvent =
    | { type: 'doc.presence'; docId: string; users: DocPresenceUserDto[] }
    | {
          type: 'doc.live';
          docId: string;
          userId: string;
          userName: string;
          color: string;
          title: string;
          contentJson: ProseMirrorDoc;
      }
    | {
          type: 'doc.saved';
          docId: string;
          userId: string;
          title: string;
          contentJson: ProseMirrorDoc;
          version: number;
          updatedAt: string;
      }
    | { type: 'message.created'; message: MessageDto }
    | { type: 'notification.created'; userId: string }
    | {
          type: 'workspace.invalidate';
          scope: 'docs' | 'issues' | 'members';
          entityId?: string;
      }
    | { type: 'member.removed'; userId: string; workspaceId: string }
    | { type: 'instance.reset' };

export interface ExtractedEntityLink {
    targetType: 'doc' | 'issue';
    targetId: string;
    linkKind: 'embed' | 'mention';
}

interface ProseMirrorNodeLike {
    type?: string;
    attrs?: Record<string, unknown>;
    content?: ProseMirrorNodeLike[];
}

// ProseMirror JSON에서 이슈 임베드·문서/이슈 멘션 링크를 중복 없이 추출
export function extractEntityLinks(doc: unknown): ExtractedEntityLink[] {
    const seen = new Set<string>();
    const links: ExtractedEntityLink[] = [];

    const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') {
            return;
        }
        const n = node as ProseMirrorNodeLike;
        if (n.type === 'issueEmbed' && typeof n.attrs?.issueId === 'string') {
            const key = `issue:${n.attrs.issueId}:embed`;
            if (!seen.has(key)) {
                seen.add(key);
                links.push({ targetType: 'issue', targetId: n.attrs.issueId, linkKind: 'embed' });
            }
        } else if (
            n.type === 'entityMention' &&
            (n.attrs?.entityType === 'doc' || n.attrs?.entityType === 'issue') &&
            typeof n.attrs?.entityId === 'string'
        ) {
            const key = `${n.attrs.entityType}:${n.attrs.entityId}:mention`;
            if (!seen.has(key)) {
                seen.add(key);
                links.push({
                    targetType: n.attrs.entityType,
                    targetId: n.attrs.entityId,
                    linkKind: 'mention'
                });
            }
        }
        if (Array.isArray(n.content)) {
            for (const child of n.content) {
                visit(child);
            }
        }
    };

    visit(doc);
    return links;
}

// ProseMirror JSON에서 @멤버 멘션(entityType === 'user') 대상 userId 목록을 중복 없이 추출
export function extractMentionedUserIds(doc: unknown): string[] {
    const seen = new Set<string>();
    const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        const n = node as ProseMirrorNodeLike;
        if (
            n.type === 'entityMention' &&
            n.attrs?.entityType === 'user' &&
            typeof n.attrs?.entityId === 'string' &&
            n.attrs.entityId.length > 0
        ) {
            seen.add(n.attrs.entityId);
        }
        if (Array.isArray(n.content)) {
            for (const child of n.content) {
                visit(child);
            }
        }
    };
    visit(doc);
    return [...seen];
}
