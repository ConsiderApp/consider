# Contributing to Consider

Thank you for contributing to **Consider**! Consider is licensed under **Apache-2.0** and designed to stay fast, maintainable, and runnable on low-spec self-hosted servers (`1 vCPU / 1GB RAM`, `amd64` and `arm64`).

## Prerequisites

- **Node.js 26+**
- **pnpm 12+**
- **Docker** (Linux or Windows Docker Desktop)

## Quick Local Setup

```bash
# 1. Start local PostgreSQL 16 Alpine
pnpm db:up

# 2. Install workspace dependencies
pnpm install

# 3. Start API (:3000) + Web (:5173)
pnpm dev
```

To populate a sample workspace (documents + embedded issues + cycle + labels) on a fresh database:

```bash
pnpm db:seed
# Demo login: demo@consider.local / consider1234
```

## Monorepo Layout

- `packages/shared` — Shared Zod schemas, DTO types, error codes, and pure ProseMirror/Markdown utilities.
- `apps/server` — Node.js 26 + Hono + Drizzle ORM + static SPA serving.
- `apps/web` — React 19 + Vite + Tailwind CSS v4 + Tiptap block editor.
- `docs/ARCHITECTURE.md` — System architecture, DB schema, API contracts, and security invariants.

## Adding a Translation (i18n)

1. Copy `apps/web/src/i18n/locales/en.json` to `apps/web/src/i18n/locales/<locale>.json`.
2. Register the locale code in `packages/shared/src/constants.ts` (`LOCALES`) and `apps/web/src/i18n/index.tsx`.
3. Run `pnpm run check:i18n` to verify all keys match `en.json`.

## Verification Before Opening a PR

```bash
pnpm run check:i18n
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run build
```
