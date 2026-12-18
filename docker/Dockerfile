# Stage 1: build monorepo (Node 26 Alpine + pnpm 12)
FROM node:26-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@12.18.0

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/web apps/web
COPY apps/server apps/server

RUN pnpm --filter @consider/shared build \
 && pnpm --filter @consider/web build \
 && pnpm --filter @consider/server build \
 && pnpm --filter @consider/server --prod --legacy deploy /prod/server

# Stage 2: minimal non-root production runtime
FROM node:26-alpine AS runner
WORKDIR /app

ARG APP_VERSION=

LABEL org.opencontainers.image.authors="zzansalt (https://github.com/zzansalt)" \
      org.opencontainers.image.source="https://github.com/ConsiderApp/consider" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV NODE_ENV=production \
    PORT=3000 \
    UPLOAD_DIR=/data/uploads \
    APP_VERSION=${APP_VERSION} \
    NODE_OPTIONS="--max-old-space-size=256"

RUN addgroup -S app && adduser -S app -G app \
 && mkdir -p /data/uploads && chown -R app:app /data

COPY --from=builder --chown=app:app /prod/server ./
COPY --from=builder --chown=app:app /app/apps/web/dist ./public

USER app
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "dist/index.js"]
