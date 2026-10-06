#!/usr/bin/env bash
# dbmate against one environment's database: scripts/dbmate.sh <env> <dbmate args...>
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
env="${1:?usage: scripts/dbmate.sh <env> <dbmate args...>}"; shift
docker compose --progress quiet run --rm --no-deps -T \
  -e "DATABASE_URL=postgres://postgres:${POSTGRES_PASSWORD}@postgres:5432/shearpath_${env}?sslmode=disable" \
  dbmate "$@"
