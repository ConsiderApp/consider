<p align="left">
  <img src="assets/brand/consider-app-icon.svg" alt="Consider icon" width="56" height="56" />
</p>

# Consider

An open-source, self-hosted workspace that combines a block-based document editor with a keyboard-first issue tracker.

Consider is designed to run cleanly on low-spec personal servers (1 vCPU / 1 GB RAM, `linux/amd64`, `linux/arm64`, and Windows Docker Desktop) using only two containers: the application server and PostgreSQL.

## Features

- **Unified Block Editor & Issue Tracker**: Write nested documents and issue descriptions with the same Tiptap/ProseMirror block editor (12 core blocks, `/` slash menu, Markdown shortcuts, image paste/drop uploads, Korean IME safe).
- **Native Document–Issue Linking**: Create and embed live issue cards inline via `/issue`, convert selected text into tracked issues, reference items with `#KEY` and `@doc`, and inspect automatic backlinks on both sides.
- **Keyboard-First Issue Workflow**: List and Kanban views, single-level sub-issues, cycles with progress tracking, labels, activity timeline, comments, `Cmd/Ctrl + K` unified search, and a polled Inbox without WebSocket overhead.
- **Pure Self-Hosted Auth (No SMTP Required)**: First-boot `/setup` wizard creates your workspace and owner account. Add members directly with initial passwords or via single-use invite links, and reset passwords via admin UI links or CLI.
- **Low Resource Footprint**: React SPA + Hono (Node.js 26) served from one container alongside tuned PostgreSQL 16 Alpine (~75 MiB idle combined RAM, no Redis or Elasticsearch required).
- **Data Portability & i18n**: Export/import documents in GFM Markdown, soft-delete trash with restore, automatic orphan attachment cleanup, and built-in English/Korean localization.

## Quick Start (Docker Compose)

Supported platforms: Linux (`amd64`, `arm64` including Raspberry Pi 4/5) and Windows Docker Desktop.

```bash
git clone https://github.com/ConsiderApp/consider.git
cd consider

cp .env.example .env
# Edit .env and set strong values for POSTGRES_PASSWORD and SESSION_SECRET
# (e.g. openssl rand -hex 32)

docker compose -f docker/docker-compose.yml up -d
```

Open `http://localhost:3000` in your browser. On first launch, Consider redirects to `/setup` to configure the instance, first workspace, and owner account.

### HTTPS & Reverse Proxy

Consider supports root-path or subdomain hosting (`https://consider.example.com`). Subpath hosting (`/consider`) is not supported.

Set `APP_URL=https://consider.example.com` in `.env` so session cookies automatically enable the `Secure` flag, then point your reverse proxy to port `3000`. Example with Caddy:

```caddyfile
consider.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

## Operations

### Backup & Restore

```bash
# Create a single .tar.gz archive (PostgreSQL dump + uploads volume)
sh scripts/backup.sh

# Restore from an archive
sh scripts/restore.sh backups/consider-backup-YYYYMMDD-HHMMSS.tar.gz
```

### Emergency Password Reset (CLI)

If an administrator loses access on a server without email/SMTP:

```bash
docker compose -f docker/docker-compose.yml exec app \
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

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the database schema, API contracts, security invariants, and roadmap.

## Contributing

Contributions and translations are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before opening a pull request.

## Authors

- [zzansalt](https://github.com/zzansalt)

## License

Licensed under the Apache License, Version 2.0. See [LICENSE.txt](LICENSE.txt) for details.
