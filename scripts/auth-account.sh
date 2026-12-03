#!/usr/bin/env bash
# Host commands on an account (#184, ADR 0022), in the api image:
#   pnpm auth:account <env> disable --username <username>   # everywhere, at once
#   pnpm auth:account <env> delete --username <username>    # asks for the username again
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
db=$(env_database "${1:-}")
shift
tty=()
if [ -t 0 ]; then tty=(-it); else tty=(-T); fi

docker compose --progress quiet run --rm --no-deps "${tty[@]}" \
  -e DB_NAME="$db" \
  api node --import @swc-node/register/esm-register src/auth/account.ts "$@"
