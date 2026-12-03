#!/usr/bin/env bash
# Creates a workspace and its first administrator (ADR 0022), in the api image:
#   pnpm auth:bootstrap <env> --workspace <name> --username <username> --display-name <name>
# Asks for the password on the terminal; refuses an existing username. Works in every environment,
# prod included: the workspace is real (not fictional). Running it again adds a further workspace.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
db=$(env_database "${1:-}")
shift
if [ ! -t 0 ]; then
  echo "the password is asked for on a terminal: run this command interactively, not from a pipe" >&2
  exit 2
fi

docker compose --progress quiet run --rm --no-deps -it \
  -e DB_NAME="$db" \
  api node --import @swc-node/register/esm-register src/auth/bootstrap.ts "$@"
