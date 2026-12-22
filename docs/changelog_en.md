[한국어](../CHANGELOG.md) | **English**

# Changelog

All notable changes, new features, bug fixes, and security updates for Consider are documented in this file.

---

## [0.1.2] - 2026-12-22

Adds per-document/category access permissions with inheritance, workspace-wide member permissions for documents and issues, realtime eviction of revoked documents, and a recursive CTE optimization for single-document permission checks.

### New
- **Per-Document & Category Access Permissions (Migration `0006_document_permissions`)**:
  - Added a permissions modal on every document and category to configure **default workspace access** (`inherit` / `edit` / `view` / `none`) and **per-member overrides** (`none` / `view` / `edit` / `manage`) with recursive parent-to-child inheritance.
  - Restricted items display lock indicators in the document tree; `view`-only documents open in read-only mode with editor lock and a Read-only badge.
  - Added `GET/PUT /api/v1/w/:ws/docs/:id/permissions` (`manage` only) and filtered restricted documents across tree, trash, search, and backlinks.
- **Workspace-Wide Member Permissions for Docs & Issues (Migration `0007_member_permissions`)**:
  - Added inline permission controls in Settings → Members for each `member` covering `View` / `Create` / `Edit` / `Delete` across both **Documents & categories** and **Issues**, plus `Allow all` and `Read-only` presets.
  - Enforced across documents, issues, cycles, labels, search, and backlinks on both server and UI.

### Fixed
- Fixed live permission updates failing to invalidate open child documents when a parent category's permissions changed, and fixed revoked (`403`) or deleted (`404`) documents remaining visible in the right editor pane.
- Discarded pending unsaved autosave drafts immediately when an open document is downgraded to read-only (`view`).

### Performance
- Optimized single-document permission checks (`requireDocumentAccess`) to fetch only the ancestor chain via a single recursive CTE query instead of scanning all workspace documents.

---

## [0.1.1] - 2026-12-18

Adds customizable multi-use invite links with an admin status dashboard and an admin System version & update panel.

### New
- **Custom Multi-Use Invite Links & Status Dashboard (Admin Only)**:
  - Customize invite link codes (`/invite/<custom-code>`, automatically normalized to lowercase), expiration (1h–1y), max uses (1–50 or unlimited), and role (`member`/`admin`).
  - View all workspace invite links in the new **Invite links** panel with live status badges (Active / Expired / Used up), remaining uses, expiry dates, one-click copy, and delete controls.
  - Added migration `0005_custom_invite_links` and atomic `use_count` increment on invite acceptance to prevent race conditions under concurrent sign-ups.
- **Admin System Version & Update Panel**:
  - Added the admin-only **System** tab in Settings showing the current Consider version, update availability, last check timestamp, and a manual **Check for updates** button (rate-limited).
  - Added direct links to **Release notes**, **Changelog**, and **GitHub**, along with a one-click copyable **Docker update command** guide.

---

## [0.1.0] - 2026-12-18

Initial public release of **Consider** — an open-source, self-hosted unified **block-based document editor + issue tracker** built to run smoothly on low-spec servers (`1 vCPU / 1 GB RAM`, `linux/amd64`, `linux/arm64`, and Windows Docker Desktop).

### New
- **Block-Based Document Editor & Rich Blocks**:
  - 20+ blocks: headings (`H1`–`H4`), syntax-highlighted code blocks (Java, Python, Bash, etc.), inline `KaTeX` math equations (live preview & click-to-edit), Notion-style inline toggles, callouts (info/warn/danger), tables, video embeds (YouTube/Vimeo/MP4), Notion-style URL paste menu (Keep URL / Embed / Mention), standalone image blocks, inline dates, and emojis.
  - Categorized `/` slash menu, Notion-style temporary placeholder blocks with anchored popovers (background interaction lock), left-gutter block drag-and-drop with edge auto-scroll, Korean IME composition guard, and click-below-editor bottom-line creation.
  - Category-grouped document tree (duplicate, rename, trash, open in new tab/window) and top navigator bar (back/forward history + breadcrumbs).
- **Auto-Save & Version History**:
  - 1-second debounced sequential auto-save queue (offline draft retention, exponential backoff retry, and Optimistic Locking `409` conflict protection).
  - Immutable append-only `document_versions` history, snapshot preview, line-by-line Diff comparison, and one-click restore.
- **Real-Time Collaboration & Messaging**:
  - SSE-based live document sync, collaborator mouse pointer and typing caret indicators.
  - Instant Inbox notifications for `@member` mentions with single and bulk notification deletion.
  - Workspace team channel and 1:1 direct messages with per-thread unread badges.
- **Native Document–Issue Linking & Issue Tracker**:
  - Inline `/issue` live embed cards, convert text selection to issue, `#KEY` and `@doc` mentions, and bidirectional backlinks.
  - List and Kanban board views, single-level sub-issues, cycles with progress tracking, labels, activity timeline, comments, and `pg_trgm` unified search.
- **Self-Hosted Setup, Operations & Admin Controls**:
  - First-boot `/setup` wizard, direct admin member creation, single-use invite links, and UI/CLI password reset.
  - Admin-only **max upload size setting (`2–100 MB`)**, **workspace data reset**, and **full factory reset**.
  - Versioned `schema_migrations` auto-runner, GitHub release update notifier banner, GFM Markdown export/import, orphan attachment GC, and backup/restore scripts (`scripts/backup.sh`, `scripts/restore.sh`).

### Fixed
- Fixed `ByteString > 255` server crash on non-ASCII (e.g. Korean) filenames in `Content-Disposition` headers using RFC 5987 UTF-8 encoding.
- Fixed cursor jumping to the previous block when inserting `/page`, `/math`, `/video`, or `/image` via `onBlur`, and fixed scroll jumping to the bottom on block drag-and-drop.
- Fixed `BlockEditor` infinite re-render loop, `postgres.js` `ReservedSql` transaction migration failure, and SSE reconnect loop on route transitions.

### Security
- Prevented privilege escalation where regular `member` accounts could create a workspace to gain `owner` access to factory reset or global settings.
- Enforced cross-workspace IDOR isolation across issue `assigneeId`/`cycleId`, backlinks, notifications, and document `presence`/`live` endpoints.
- Hardened rate limiting to ignore spoofed `X-Forwarded-For` headers unless `TRUST_PROXY=true`, added per-email throttling, and eliminated login email enumeration timing differences.
- Blocked `javascript:` / `data:` URL schemes in Markdown import and editor nodes, restricted `KaTeX` macro expansion, added strict `Content-Security-Policy` headers, and enforced 2 MB JSON + streaming upload `bodyLimit` guards.
- Patched production dependencies (`@hono/node-server`, `zod` v4) to achieve 0 known advisories in `pnpm audit --prod`.
