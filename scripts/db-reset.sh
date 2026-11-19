#!/usr/bin/env bash
# Resets one environment's demo (ADR 0015): `SEED_ALLOWED=true pnpm db:reset <env>`. Seeds a new
# demo workspace and retires the earlier ones, in the api image as shearpath_app, after the stack
# is built and migrated. The reset itself refuses unless SEED_ALLOWED=true, which only dev and
# staging set. Visitors on the old workspace rejoin the new one and reload.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
db=$(env_database "${1:-}")
if [[ $1 == prod ]]; then
  echo "the demo reset is refused in prod: prod holds real data (ADR 0014)" >&2
  exit 1
fi

docker compose --progress quiet run --rm --no-deps -T \
  -e DB_NAME="$db" -e SEED_ALLOWED="${SEED_ALLOWED:-}" \
  api node --import @swc-node/register/esm-register src/seed/reset.ts
