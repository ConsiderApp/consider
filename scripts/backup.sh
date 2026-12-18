#!/usr/bin/env sh
set -eu

# Consider 백업 스크립트: PostgreSQL 덤프 + uploads 볼륨을 단일 .tar.gz 아카이브로 생성
COMPOSE_FILE="${COMPOSE_FILE:-docker/docker-compose.yml}"
ENV_FILE="${ENV_FILE:-.env}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
TMP_DIR="$(mktemp -d)"
ARCHIVE_PATH="${BACKUP_DIR}/consider-backup-${TIMESTAMP}.tar.gz"

trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$BACKUP_DIR"

if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
    COMPOSE_ARGS="--env-file $ENV_FILE -f $COMPOSE_FILE"
else
    COMPOSE_ARGS="-f $COMPOSE_FILE"
fi

PG_USER="${POSTGRES_USER:-consider}"
PG_DB="${POSTGRES_DB:-consider}"

echo "[backup] dumping PostgreSQL database (${PG_DB})..."
# shellcheck disable=SC2086
docker compose $COMPOSE_ARGS exec -T postgres \
    pg_dump -U "$PG_USER" -d "$PG_DB" --format=custom --no-owner > "${TMP_DIR}/db.dump"

echo "[backup] archiving uploads volume..."
# shellcheck disable=SC2086
docker compose $COMPOSE_ARGS exec -T app \
    tar -C /data -cf - uploads > "${TMP_DIR}/uploads.tar"

tar -C "$TMP_DIR" -czf "$ARCHIVE_PATH" db.dump uploads.tar
echo "[backup] done: ${ARCHIVE_PATH}"
