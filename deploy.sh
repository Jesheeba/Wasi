#!/usr/bin/env bash
# Deploy Wasi CRM: build -> migrate (gated) -> restart, in that order.
#
# The gate: migrations run in a throwaway container from the image just
# built. If that exits non-zero, the script exits before touching the
# running container, so a bad migration can't take down a working
# deployment - the old container just keeps serving traffic on the old
# schema until someone fixes the migration and re-runs this script.
set -euo pipefail

cd "$(dirname "$0")"

echo "==> Building image"
docker compose build wasi-crm

# MIGRATION_DATABASE_URL (in server/.env.production) should be Supabase's
# session-mode pooler (port 5432). Migrations take a session advisory lock;
# over the transaction-mode pooler (6543, DATABASE_URL) a crashed or
# interrupted run left that lock on a reused backend and blocked every
# later deploy with "Another migration is already running". In session
# mode the lock belongs to this run's own connection and ends with it.
MIGRATE_DB_ARGS=()
if grep -q '^MIGRATION_DATABASE_URL=' server/.env.production 2>/dev/null; then
  MIGRATE_DB_ARGS=(-d MIGRATION_DATABASE_URL)
else
  echo "!! MIGRATION_DATABASE_URL not set - migrating over DATABASE_URL (transaction pooler, lock can stick)" >&2
fi

echo "==> Running migrations (gate: deploy aborts on failure, current container untouched)"
if ! docker compose run --rm wasi-crm npx node-pg-migrate up -m src/db/migrations ${MIGRATE_DB_ARGS[@]+"${MIGRATE_DB_ARGS[@]}"}; then
  echo "!! Migration failed - deploy aborted. Nothing was restarted." >&2
  exit 1
fi

echo "==> Migrations OK - starting/restarting the app"
docker compose up -d --no-deps wasi-crm

echo "==> Pruning dangling images"
docker image prune -f

echo "==> Done. Tail logs with: docker compose logs -f wasi-crm"
