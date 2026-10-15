#!/usr/bin/env bash
# The fresh-machine path: one migration command, then `docker compose up` (#34). Sets up and
# migrates the dev database, builds and starts the whole Compose stack, waits until every service
# is healthy, then checks the proxy's routes: / to web and /api to api. `--wait` accepts a service
# without a health check as merely running, so the script also fails if any service lacks one.
# The stack keeps running; `docker compose down` stops it.
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/db-setup.sh dev
docker compose up --detach --build --wait --wait-timeout 180

unhealthy=$(docker compose ps --format '{{.Service}} {{.Health}}' | awk '$2 != "healthy" { print $1 }')
[[ -z $unhealthy ]] || { echo "not healthy (or no health check): $unhealthy" >&2; exit 1; }

base="http://127.0.0.1:${PROXY_PORT:-8420}"
health=$(curl --fail --silent --show-error "$base/api/v1/health")
[[ $health == '{"status":"ok"}' ]] || { echo "unexpected /api/v1/health: $health" >&2; exit 1; }
curl --fail --silent --show-error "$base/" | grep -q '<div id="app">' || { echo "/ is not the web build" >&2; exit 1; }
echo "stack is up: $base"
