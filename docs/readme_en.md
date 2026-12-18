[한국어](../README.md) | **English**

<div align="center">
  <img src="../assets/brand/consider-app-icon.svg" alt="Consider icon" width="120" height="120">

  <h1>Consider</h1>

  <h3>
    <strong>The Open Source Document Editor</strong>
  </h3>

  [![GitHub release](https://img.shields.io/github/release/ConsiderApp/consider?logo=github)](https://github.com/ConsiderApp/consider/releases)
  [![GitHub License](https://img.shields.io/github/license/ConsiderApp/consider)](https://github.com/ConsiderApp/consider/blob/main/LICENSE.txt)
</div>

An open-source, self-hosted workspace that combines a block-based document editor with a keyboard-first issue tracker as a free alternative to Notion and Linear.

Consider runs on just two containers (app server + PostgreSQL) and is tuned for low-spec personal servers (`1 vCPU / 1 GB RAM`, `linux/amd64`, `linux/arm64`, and Windows Docker Desktop).

## Features

- **Block-Based Document Editor**: 20+ blocks (H1–H4, syntax-highlighted code blocks, KaTeX math, inline toggles, callouts, tables, video, URL embed/mention, standalone image blocks), categorized `/` slash menu, Notion-style inline popovers, left-gutter drag-and-drop with edge auto-scroll, Korean IME safety, category-grouped tree, and top document navigator bar.
- **Auto-Save & Version History**: 1-second debounced sequential auto-save queue (offline retry + Optimistic Locking), append-only version snapshots, snapshot preview, line-by-line Diff comparison, and one-click restore.
- **Real-Time Collaboration & Messaging**: SSE live document sync, collaborator mouse pointer and typing caret indicators, instant `@member` mention Inbox alerts, workspace team channel, and 1:1 direct messages.
- **Native Document–Issue Linking**: Create and embed live issue cards inline via `/issue`, convert selected text into tracked issues, reference items with `#KEY` and `@doc`, and inspect automatic backlinks on both sides.
- **Keyboard-First Issue Tracker**: List and Kanban views, single-level sub-issues, cycles with progress tracking, labels, activity timeline, comments, and unified search.
- **Pure Self-Hosted Auth & Admin Controls (No SMTP Required)**: First-boot `/setup` wizard creates your workspace and owner account. Add members directly or via single-use invite links, reset passwords via UI or CLI, configure max upload size, and run admin-only workspace or full factory resets.
- **Low Resource Footprint & Data Portability**: React SPA + Hono (Node.js 26) served from one container alongside tuned PostgreSQL 16 Alpine (~75 MiB idle combined RAM), with GFM Markdown export/import, soft-delete trash with restore, and automatic orphan attachment cleanup.

## Quick Start (Docker Compose)

**Supported platforms**: Linux (`amd64`, `arm64` including Raspberry Pi 4/5) · Windows 10/11 (Docker Desktop)

```bash
git clone https://github.com/ConsiderApp/consider.git
cd consider

cp .env.example .env
# Edit .env and set strong values for POSTGRES_PASSWORD and SESSION_SECRET
# (e.g. openssl rand -hex 32)

docker compose --env-file .env -f docker/docker-compose.yml up -d
```

Open `http://localhost:3000` in your browser. On first launch, Consider redirects to `/setup` to configure the instance, first workspace, and owner account.

### Custom Port, HTTPS & Reverse Proxy

- **LAN IP + custom port** (e.g. `http://192.168.0.10:3999`): Set `APP_PORT` and `APP_URL` in `.env` to match the exact URL you browse from, then restart Compose.
  ```env
  APP_PORT=3999
  APP_URL=http://192.168.0.10:3999
  ```
- **Custom domain + automatic HTTPS**: Root-path or subdomain hosting (`https://consider.example.com`) is supported (subpath `/consider` is not supported). Setting `APP_URL=https://consider.example.com` and `TRUST_PROXY=true` in `.env` automatically enables `Secure` session cookies, HSTS, and real client-IP rate limiting behind your reverse proxy.

Example with Caddy (automatic Let's Encrypt certificates):

```caddyfile
consider.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

If your server sits behind NAT without port forwarding, Cloudflare Tunnel (`cloudflared`) pointing to `http://127.0.0.1:3000` works out of the box with `APP_URL=https://consider.example.com`.

## Operations

### Updating

Database state (`pg_data`) and uploaded files (`uploads_data`) live in dedicated Docker volumes. On startup, Consider automatically runs any pending versioned SQL migrations tracked in `schema_migrations`.

```bash
# 1. (Recommended) Create a backup before updating
sh scripts/backup.sh

# 2. Pull the latest image and recreate the app container (data preserved)
docker compose --env-file .env -f docker/docker-compose.yml pull
docker compose --env-file .env -f docker/docker-compose.yml up -d
```

- **Pinning a specific version**: Set `CONSIDER_IMAGE=ghcr.io/considerapp/consider:0.1.0` in `.env` and bump the tag whenever you are ready to upgrade.
- **Update notifications**: Consider checks GitHub Releases on startup and every 12 hours, logging a notice and displaying a dismissible banner to workspace admins when a newer stable release is out. Set `CHECK_UPDATES=false` in `.env` for air-gapped servers.

### Backup & Restore

```bash
# Create a single .tar.gz archive (PostgreSQL dump + uploads volume)
sh scripts/backup.sh

# Restore from an archive
sh scripts/restore.sh backups/consider-backup-YYYYMMDD-HHMMSS.tar.gz
```

### Password Reset (CLI)

If an administrator loses access on a server without email/SMTP:

```bash
docker compose --env-file .env -f docker/docker-compose.yml exec app \
    node dist/cli/reset-password.js admin@example.com
```

This prints a single-use password reset URL valid for 24 hours.

## Local Development

Prerequisites: **Node.js 26+**, **pnpm 12+**, and **Docker**.

```bash
# 1. Start local PostgreSQL 16 Alpine
pnpm db:up

# 2. Install workspace dependencies
pnpm install

# 3. (Optional) Seed a demo workspace (demo@consider.local / consider1234)
pnpm db:seed

# 4. Run API (:3000) and Web (:5173) concurrently
pnpm dev
```

### Verification Commands

```bash
pnpm run verify       # Run all 5 checks below in sequence
pnpm run check:i18n   # Verify en/ko locale key parity
pnpm run typecheck    # TypeScript check across all packages
pnpm run lint         # ESLint
pnpm run test         # Vitest unit tests
pnpm run build        # Production build (shared -> web -> server)
```

## Tech Stack & Architecture

- **Frontend (`apps/web`)**: React 19, Vite, Tailwind CSS v4, TanStack Query, Zustand, Tiptap (ProseMirror), Lucide Icons
- **Backend (`apps/server`)**: Node.js 26, Hono, Drizzle ORM, PostgreSQL 16 (`pg_trgm` search, `crypto.scrypt` auth)
- **Shared (`packages/shared`)**: Zod contracts, error codes, DTO types, ProseMirror/Markdown utilities

See [ARCHITECTURE.md](ARCHITECTURE.md) for the database schema, API contracts, security invariants, and roadmap, and [changelog_en.md](changelog_en.md) ([한국어](../CHANGELOG.md)) for release notes.

## Contributing & Security

Contributions and translations are welcome. Read [CONTRIBUTING.md](../CONTRIBUTING.md) and [SECURITY.md](../SECURITY.md) before opening a pull request.

## License

[Apache-2.0 License](../LICENSE.txt)
