export const LOCALES = ['en', 'ko'] as const;
export type Locale = (typeof LOCALES)[number];

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const ISSUE_STATUSES = [
    'backlog',
    'todo',
    'in_progress',
    'in_review',
    'done',
    'canceled'
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = [0, 1, 2, 3, 4] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

export const AUTH_TOKEN_KINDS = ['invite', 'password_reset'] as const;
export type AuthTokenKind = (typeof AUTH_TOKEN_KINDS)[number];
