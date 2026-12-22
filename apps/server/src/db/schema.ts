import {
    boolean,
    doublePrecision,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    smallint,
    text,
    timestamp,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';

export const instanceSettings = pgTable('instance_settings', {
    id: integer('id').primaryKey().default(1),
    instanceName: text('instance_name').notNull().default('Consider'),
    defaultLocale: text('default_locale').notNull().default('en'),
    setupCompleted: boolean('setup_completed').notNull().default(false),
    maxUploadMb: integer('max_upload_mb').notNull().default(10),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const users = pgTable('users', {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    avatarUrl: text('avatar_url'),
    locale: text('locale').notNull().default('en'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const sessions = pgTable(
    'sessions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        tokenHash: text('token_hash').notNull().unique(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_sessions_user_id').on(t.userId)]
);

export const workspaces = pgTable('workspaces', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    issuePrefix: text('issue_prefix').notNull().default('CON'),
    nextIssueNumber: integer('next_issue_number').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const workspaceMembers = pgTable(
    'workspace_members',
    {
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        role: text('role').notNull().default('member'),
        permissions: jsonb('permissions').notNull().default({}),
        joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })]
);

export const authTokens = pgTable(
    'auth_tokens',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        tokenHash: text('token_hash').notNull().unique(),
        kind: text('kind').notNull(),
        workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
        targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'cascade' }),
        role: text('role').notNull().default('member'),
        displayCode: text('display_code'),
        maxUses: integer('max_uses').default(1),
        useCount: integer('use_count').notNull().default(0),
        createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        usedAt: timestamp('used_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_auth_tokens_workspace').on(t.workspaceId)]
);

export const documents = pgTable(
    'documents',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        parentId: uuid('parent_id'),
        title: text('title').notNull().default(''),
        icon: text('icon'),
        contentJson: jsonb('content_json').notNull().default({ type: 'doc', content: [] }),
        searchText: text('search_text').notNull().default(''),
        position: doublePrecision('position').notNull().default(1000),
        version: integer('version').notNull().default(1),
        defaultAccess: text('default_access').notNull().default('inherit'),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
        createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
        updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_documents_workspace_parent').on(t.workspaceId, t.parentId)]
);

export const documentPermissions = pgTable(
    'document_permissions',
    {
        documentId: uuid('document_id')
            .notNull()
            .references(() => documents.id, { onDelete: 'cascade' }),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        access: text('access').notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [
        primaryKey({ columns: [t.documentId, t.userId] }),
        index('idx_document_permissions_ws_user').on(t.workspaceId, t.userId)
    ]
);

export const documentVersions = pgTable(
    'document_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        documentId: uuid('document_id')
            .notNull()
            .references(() => documents.id, { onDelete: 'cascade' }),
        versionNumber: integer('version_number').notNull(),
        title: text('title').notNull().default(''),
        contentJson: jsonb('content_json').notNull(),
        contentHash: text('content_hash').notNull(),
        editedBy: uuid('edited_by').references(() => users.id, { onDelete: 'set null' }),
        restoredFromVersion: integer('restored_from_version'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [
        uniqueIndex('uq_document_versions_doc_num').on(t.documentId, t.versionNumber),
        index('idx_document_versions_doc_created').on(t.documentId, t.createdAt)
    ]
);

export const cycles = pgTable('cycles', {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
        .notNull()
        .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const labels = pgTable(
    'labels',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        color: text('color').notNull().default('#6B7280'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [uniqueIndex('uq_labels_workspace_name').on(t.workspaceId, t.name)]
);

export const issues = pgTable(
    'issues',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        parentIssueId: uuid('parent_issue_id'),
        number: integer('number').notNull(),
        title: text('title').notNull(),
        descriptionJson: jsonb('description_json').notNull().default({ type: 'doc', content: [] }),
        searchText: text('search_text').notNull().default(''),
        status: text('status').notNull().default('todo'),
        priority: smallint('priority').notNull().default(0),
        assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
        cycleId: uuid('cycle_id').references(() => cycles.id, { onDelete: 'set null' }),
        sortOrder: doublePrecision('sort_order').notNull().default(1000),
        version: integer('version').notNull().default(1),
        createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [
        uniqueIndex('uq_issues_workspace_number').on(t.workspaceId, t.number),
        index('idx_issues_workspace_status').on(t.workspaceId, t.status)
    ]
);

export const issueLabels = pgTable(
    'issue_labels',
    {
        issueId: uuid('issue_id')
            .notNull()
            .references(() => issues.id, { onDelete: 'cascade' }),
        labelId: uuid('label_id')
            .notNull()
            .references(() => labels.id, { onDelete: 'cascade' })
    },
    (t) => [primaryKey({ columns: [t.issueId, t.labelId] })]
);

export const comments = pgTable(
    'comments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        issueId: uuid('issue_id')
            .notNull()
            .references(() => issues.id, { onDelete: 'cascade' }),
        authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
        bodyJson: jsonb('body_json').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_comments_issue_id').on(t.issueId)]
);

export const issueActivities = pgTable(
    'issue_activities',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        issueId: uuid('issue_id')
            .notNull()
            .references(() => issues.id, { onDelete: 'cascade' }),
        actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
        action: text('action').notNull(),
        payload: jsonb('payload').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_issue_activities_issue_id').on(t.issueId)]
);

export const notifications = pgTable(
    'notifications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
        kind: text('kind').notNull(),
        entityType: text('entity_type').notNull(),
        entityId: uuid('entity_id').notNull(),
        readAt: timestamp('read_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_notifications_user_unread').on(t.userId, t.readAt)]
);

export const entityLinks = pgTable(
    'entity_links',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        sourceType: text('source_type').notNull(),
        sourceId: uuid('source_id').notNull(),
        targetType: text('target_type').notNull(),
        targetId: uuid('target_id').notNull(),
        linkKind: text('link_kind').notNull()
    },
    (t) => [
        index('idx_entity_links_source').on(t.workspaceId, t.sourceType, t.sourceId),
        index('idx_entity_links_target').on(t.workspaceId, t.targetType, t.targetId)
    ]
);

export const attachments = pgTable(
    'attachments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
        storageKey: text('storage_key').notNull().unique(),
        originalName: text('original_name').notNull(),
        mimeType: text('mime_type').notNull(),
        sizeBytes: integer('size_bytes').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_attachments_workspace').on(t.workspaceId)]
);

export const messages = pgTable(
    'messages',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        workspaceId: uuid('workspace_id')
            .notNull()
            .references(() => workspaces.id, { onDelete: 'cascade' }),
        senderId: uuid('sender_id')
            .notNull()
            .references(() => users.id, { onDelete: 'cascade' }),
        recipientId: uuid('recipient_id').references(() => users.id, { onDelete: 'cascade' }),
        body: text('body').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => [index('idx_messages_workspace_created').on(t.workspaceId, t.createdAt)]
);
