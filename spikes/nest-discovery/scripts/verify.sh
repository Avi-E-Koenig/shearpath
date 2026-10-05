#!/usr/bin/env bash
# The environment's verify command: for dev, the API suite against the dev database.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
env="${1:?usage: scripts/verify.sh <env>}"
DATABASE_URL="postgres://shearpath_app:${APP_DB_PASSWORD}@localhost:5418/shearpath_${env}" \
ADMIN_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@localhost:5418/shearpath_${env}" \
  pnpm --filter @spike/api test
