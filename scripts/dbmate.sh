#!/usr/bin/env bash
# dbmate against one environment's database, as shearpath_migrator (ADR 0019, ADR 0020):
#   pnpm dbmate <env> <status|up|rollback|...>
# Trust its exit code, not its log: dbmate prints `Applied:` for a migration before it reports
# that the migration's transaction failed.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
db=$(env_database "${1:-}")
shift

# Passed through the environment, so the password stays off the command line. --no-deps keeps
# Compose from recreating the database container (ADR 0019).
DATABASE_URL="postgres://shearpath_migrator:${MIGRATOR_DB_PASSWORD}@postgres:5432/${db}?sslmode=disable" \
  docker compose --progress quiet run --rm --no-deps -T -e DATABASE_URL dbmate "$@"
