#!/usr/bin/env bash
# Seeds one environment's demo workspace (ADR 0015): `SEED_ALLOWED=true pnpm db:seed <env>`.
# Runs the seed in the api image as shearpath_app, after the stack is built and migrated. The
# seed itself refuses unless SEED_ALLOWED=true, which only dev and staging set; it does nothing
# when a current demo workspace already exists.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
db=$(env_database "${1:-}")

docker compose --progress quiet run --rm --no-deps -T \
  -e DB_NAME="$db" -e SEED_ALLOWED="${SEED_ALLOWED:-}" \
  api node --import @swc-node/register/esm-register src/seed/main.ts
