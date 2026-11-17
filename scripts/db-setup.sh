#!/usr/bin/env bash
# A fresh machine's one migration command (#34): `pnpm db:setup dev`, then `docker compose up`.
# Writes any missing local passwords, bootstraps the cluster and the environment's database,
# then applies every migration. On an environment that already holds data, follow
# docs/runbooks/migrations.md instead: it backs up first and applies one batch at a time.
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/env-init.sh
bash scripts/db-bootstrap.sh "${1:-}"
bash scripts/dbmate.sh "$1" up
