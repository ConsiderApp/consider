#!/usr/bin/env sh
set -eu

# Consider 복구 스크립트: backup.sh 아카이브에서 PostgreSQL과 uploads 볼륨 복원
if [ $# -lt 1 ]; then
    echo "Usage: $0 <path-to-consider-backup.tar.gz>"
    exit 1
fi

ARCHIVE_PATH="$1"
if [ ! -f "$ARCHIVE_PATH" ]; then
    echo "[restore] archive not found: ${ARCHIVE_PATH}"
    exit 1
fi

COMPOSE_FILE="${COMPOSE_FILE:-docker/docker-compose.yml}"
ENV_FILE="${ENV_FILE:-.env}"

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

printf "This will overwrite database '%s' and uploads volume. Continue? [y/N] " "$PG_DB"
read -r CONFIRM
if [ "$CONFIRM" != "y" ] && [ "$CONFIRM" != "Y" ]; then
    echo "[restore] canceled"
    exit 0
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

tar -C "$TMP_DIR" -xzf "$ARCHIVE_PATH"

echo "[restore] restoring PostgreSQL database (${PG_DB})..."
# shellcheck disable=SC2086
docker compose $COMPOSE_ARGS exec -T postgres \
    pg_restore -U "$PG_USER" -d "$PG_DB" --clean --if-exists --no-owner < "${TMP_DIR}/db.dump"

echo "[restore] restoring uploads volume..."
# shellcheck disable=SC2086
docker compose $COMPOSE_ARGS exec -T app \
    sh -c 'rm -rf /data/uploads/* && tar -C /data -xf -' < "${TMP_DIR}/uploads.tar"

echo "[restore] done"
