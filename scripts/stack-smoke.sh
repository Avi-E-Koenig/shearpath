#!/usr/bin/env bash
# Builds and starts the whole Compose stack, waits until every service is healthy, then checks
# the proxy's routes: / to web and /api to api. The stack keeps running; `docker compose down`
# stops it.
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/env-init.sh
docker compose up --detach --build --wait --wait-timeout 180

base="http://127.0.0.1:${PROXY_PORT:-8420}"
health=$(curl --fail --silent --show-error "$base/api/v1/health")
[[ $health == '{"status":"ok"}' ]] || { echo "unexpected /api/v1/health: $health" >&2; exit 1; }
curl --fail --silent --show-error "$base/" | grep -q '<div id="app">' || { echo "/ is not the web build" >&2; exit 1; }
echo "stack is up: $base"
