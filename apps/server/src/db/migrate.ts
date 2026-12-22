import { sqlClient } from './client.js';

export interface SqlMigration {
    version: string;
    name: string;
    sql: string;
}

const MIGRATION_LOCK_KEY = 74291038;

// 버전별 순차 마이그레이션 목록 (향후 컬럼 변경·데이터 이관은 '0002'부터 하단에 추가)
export const MIGRATIONS: readonly SqlMigration[] = [
    {
        version: '0001',
        name: 'initial_schema',
        sql: `
            CREATE EXTENSION IF NOT EXISTS pg_trgm;

            CREATE TABLE IF NOT EXISTS instance_settings (
                id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
                instance_name TEXT NOT NULL DEFAULT 'Consider',
                default_locale TEXT NOT NULL DEFAULT 'en',
                setup_completed BOOLEAN NOT NULL DEFAULT FALSE,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            INSERT INTO instance_settings (id, instance_name, default_locale, setup_completed)
            VALUES (1, 'Consider', 'en', FALSE)
            ON CONFLICT (id) DO NOTHING;

            CREATE TABLE IF NOT EXISTS users (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                name TEXT NOT NULL,
                avatar_url TEXT,
                locale TEXT NOT NULL DEFAULT 'en',
                must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                token_hash TEXT NOT NULL UNIQUE,
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

            CREATE TABLE IF NOT EXISTS workspaces (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                name TEXT NOT NULL,
                slug TEXT NOT NULL UNIQUE,
                issue_prefix TEXT NOT NULL DEFAULT 'CON',
                next_issue_number INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS workspace_members (
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member',
                joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                PRIMARY KEY (workspace_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS auth_tokens (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                token_hash TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL,
                workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
                target_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member',
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                used_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_auth_tokens_workspace ON auth_tokens(workspace_id);

            CREATE TABLE IF NOT EXISTS documents (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                parent_id UUID REFERENCES documents(id) ON DELETE SET NULL,
                title TEXT NOT NULL DEFAULT '',
                icon TEXT,
                content_json JSONB NOT NULL DEFAULT '{"type":"doc","content":[]}'::jsonb,
                search_text TEXT NOT NULL DEFAULT '',
                position DOUBLE PRECISION NOT NULL DEFAULT 1000,
                version INTEGER NOT NULL DEFAULT 1,
                deleted_at TIMESTAMPTZ,
                deleted_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_documents_workspace_parent ON documents(workspace_id, parent_id);
            CREATE INDEX IF NOT EXISTS idx_documents_search_trgm ON documents USING gin (title gin_trgm_ops, search_text gin_trgm_ops);

            CREATE TABLE IF NOT EXISTS cycles (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                starts_at TIMESTAMPTZ NOT NULL,
                ends_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS labels (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#6B7280',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_labels_workspace_name ON labels(workspace_id, name);

            CREATE TABLE IF NOT EXISTS issues (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                parent_issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
                number INTEGER NOT NULL,
                title TEXT NOT NULL,
                description_json JSONB NOT NULL DEFAULT '{"type":"doc","content":[]}'::jsonb,
                search_text TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'todo',
                priority SMALLINT NOT NULL DEFAULT 0,
                assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
                cycle_id UUID REFERENCES cycles(id) ON DELETE SET NULL,
                sort_order DOUBLE PRECISION NOT NULL DEFAULT 1000,
                version INTEGER NOT NULL DEFAULT 1,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_issues_workspace_number ON issues(workspace_id, number);
            CREATE INDEX IF NOT EXISTS idx_issues_workspace_status ON issues(workspace_id, status);
            CREATE INDEX IF NOT EXISTS idx_issues_search_trgm ON issues USING gin (title gin_trgm_ops, search_text gin_trgm_ops);

            CREATE TABLE IF NOT EXISTS issue_labels (
                issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
                label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
                PRIMARY KEY (issue_id, label_id)
            );

            CREATE TABLE IF NOT EXISTS comments (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
                author_id UUID REFERENCES users(id) ON DELETE SET NULL,
                body_json JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_comments_issue_id ON comments(issue_id);

            CREATE TABLE IF NOT EXISTS issue_activities (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
                actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
                action TEXT NOT NULL,
                payload JSONB NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_issue_activities_issue_id ON issue_activities(issue_id);

            CREATE TABLE IF NOT EXISTS notifications (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
                kind TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                entity_id UUID NOT NULL,
                read_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, read_at);

            CREATE TABLE IF NOT EXISTS entity_links (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                source_type TEXT NOT NULL,
                source_id UUID NOT NULL,
                target_type TEXT NOT NULL,
                target_id UUID NOT NULL,
                link_kind TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_entity_links_source ON entity_links(workspace_id, source_type, source_id);
            CREATE INDEX IF NOT EXISTS idx_entity_links_target ON entity_links(workspace_id, target_type, target_id);

            CREATE TABLE IF NOT EXISTS attachments (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
                storage_key TEXT NOT NULL UNIQUE,
                original_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_attachments_workspace ON attachments(workspace_id);
        `
    },
    {
        version: '0002',
        name: 'workspace_messages',
        sql: `
            CREATE TABLE IF NOT EXISTS messages (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                recipient_id UUID REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_messages_workspace_created
                ON messages(workspace_id, created_at DESC);
        `
    },
    {
        version: '0003',
        name: 'document_versions',
        sql: `
            CREATE TABLE IF NOT EXISTS document_versions (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                version_number INTEGER NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                content_json JSONB NOT NULL,
                content_hash TEXT NOT NULL,
                edited_by UUID REFERENCES users(id) ON DELETE SET NULL,
                restored_from_version INTEGER,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_document_versions_doc_num
                ON document_versions(document_id, version_number);
            CREATE INDEX IF NOT EXISTS idx_document_versions_doc_created
                ON document_versions(document_id, created_at DESC);
        `
    },
    {
        version: '0004',
        name: 'instance_max_upload_mb',
        sql: `
            ALTER TABLE instance_settings
                ADD COLUMN IF NOT EXISTS max_upload_mb INTEGER NOT NULL DEFAULT 10;
        `
    },
    {
        version: '0005',
        name: 'custom_invite_links',
        sql: `
            ALTER TABLE auth_tokens
                ADD COLUMN IF NOT EXISTS display_code TEXT,
                ADD COLUMN IF NOT EXISTS max_uses INTEGER DEFAULT 1,
                ADD COLUMN IF NOT EXISTS use_count INTEGER NOT NULL DEFAULT 0;
        `
    },
    {
        version: '0006',
        name: 'document_permissions',
        sql: `
            ALTER TABLE documents
                ADD COLUMN IF NOT EXISTS default_access TEXT NOT NULL DEFAULT 'inherit';

            CREATE TABLE IF NOT EXISTS document_permissions (
                document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                access TEXT NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                PRIMARY KEY (document_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_document_permissions_ws_user
                ON document_permissions(workspace_id, user_id);
        `
    },
    {
        version: '0007',
        name: 'member_permissions',
        sql: `
            ALTER TABLE workspace_members
                ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;
        `
    }
];

export function selectPendingMigrations(
    migrations: readonly SqlMigration[],
    appliedVersions: ReadonlySet<string>
): SqlMigration[] {
    const seen = new Set<string>();
    let prevVersion = '';
    const pending: SqlMigration[] = [];

    for (const migration of migrations) {
        if (seen.has(migration.version)) {
            throw new Error(`Duplicate migration version: ${migration.version}`);
        }
        if (prevVersion && migration.version <= prevVersion) {
            throw new Error(
                `Migrations must be strictly ordered (${prevVersion} -> ${migration.version})`
            );
        }
        seen.add(migration.version);
        prevVersion = migration.version;

        if (!appliedVersions.has(migration.version)) {
            pending.push(migration);
        }
    }
    return pending;
}

// 서버 기동 시 schema_migrations 테이블 기준으로 미적용 버전 SQL을 트랜잭션 단위로 1회씩 순차 실행
export async function runMigrations(): Promise<void> {
    const conn = await sqlClient.reserve();
    try {
        await conn`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
        await conn.unsafe(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        const appliedRows = await conn<Array<{ version: string }>>`
            SELECT version FROM schema_migrations
        `;
        const appliedVersions = new Set(appliedRows.map((row) => row.version));
        const pending = selectPendingMigrations(MIGRATIONS, appliedVersions);

        for (const migration of pending) {
            console.log(`[consider] applying migration ${migration.version}_${migration.name}`);
            await conn.unsafe('BEGIN');
            try {
                await conn.unsafe(migration.sql);
                await conn`
                    INSERT INTO schema_migrations (version, name)
                    VALUES (${migration.version}, ${migration.name})
                `;
                await conn.unsafe('COMMIT');
            } catch (err) {
                await conn.unsafe('ROLLBACK').catch(() => undefined);
                throw err;
            }
        }
    } finally {
        await conn`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`.catch(() => undefined);
        conn.release();
    }
}
