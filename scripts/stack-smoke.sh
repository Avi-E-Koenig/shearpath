#!/usr/bin/env bash
# The fresh-machine path: one migration command, then `docker compose up` (#34). Sets up and
# migrates the dev database, builds and starts the whole Compose stack, waits until every service
# is healthy, then checks the proxy's routes: / to web and /api to api, and the same on web-next's
# port (ADR 0023). `--wait` accepts a service without a health check as merely running, so the
# script also fails if any service lacks one. Then it seeds the demo and joins it through the
# session cookie. Last, it recreates api and checks the proxy still reaches it.
# The stack keeps running; `docker compose down` stops it.
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/db-setup.sh dev
docker compose up --detach --build --wait --wait-timeout 180
SEED_ALLOWED=true bash scripts/db-seed.sh dev

unhealthy=$(docker compose ps --format '{{.Service}} {{.Health}}' | awk '$2 != "healthy" { print $1 }')
[[ -z $unhealthy ]] || { echo "not healthy (or no health check): $unhealthy" >&2; exit 1; }

base="http://127.0.0.1:${PROXY_PORT:-8420}"
# Retries cover the proxy's 1 s DNS cache when this run rebuilt api onto a new IP.
retry=(--retry 5 --retry-delay 1 --retry-all-errors)
health=$(curl --fail --silent --show-error "${retry[@]}" "$base/api/v1/health")
[[ $health == '{"status":"ok"}' ]] || { echo "unexpected /api/v1/health: $health" >&2; exit 1; }
curl --fail --silent --show-error "${retry[@]}" "$base/" | grep -q '<div id="app">' || { echo "/ is not the web build" >&2; exit 1; }
# web-next (ADR 0023) on its own port, until the cutover: the Next.js export at /, a deep link that
# loads its own screen, a 404 for a path that is no screen, and the same api behind /api.
next="http://127.0.0.1:${PROXY_NEXT_PORT:-8421}"
curl --fail --silent --show-error "${retry[@]}" "$next/" | grep -q '/_next/static/' || { echo "$next/ is not the web-next build" >&2; exit 1; }
curl --fail --silent --show-error "${retry[@]}" "$next/sign-in" | grep -q '/_next/static/' || { echo "$next/sign-in doesn't load (deep link)" >&2; exit 1; }
[[ $(curl --silent --output /dev/null --write-out '%{http_code}' "$next/no-such-screen") == 404 ]] || { echo "$next/no-such-screen is not a 404" >&2; exit 1; }
health=$(curl --fail --silent --show-error "${retry[@]}" "$next/api/v1/health")
[[ $health == '{"status":"ok"}' ]] || { echo "unexpected $next/api/v1/health: $health" >&2; exit 1; }
# A visitor joins the seeded demo through the session cookie, and sees its plant as the supervisor
# (ADR 0015, ADR 0022).
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT
curl --fail --silent --show-error -c "$jar" "$base/api/v1/session" >/dev/null
curl --fail --silent --show-error -b "$jar" -H 'Acting-Role: supervisor' "$base/api/v1/ledger/locations" | grep -q '"code":"rack-a1"' \
  || { echo "the session cookie doesn't reach the seeded demo plant" >&2; exit 1; }
# The proxy forwards the browser's Host, port included, so a command from the app's own origin passes
# the api's origin check and one from another site doesn't (ADR 0022). Without an Idempotency-Key,
# the first records nothing: it stops at 400 idempotency-key-required.
command_code() {
  curl --silent --show-error -b "$jar" -X POST -H "Origin: $1" -H 'Acting-Role: warehouse' -H 'Content-Type: application/json' -d '{}' "${2:-$1}/api/v1/inventory/lots" \
    | grep -o '"code":"[a-z-]*"'
}
[[ $(command_code "$base") == '"code":"idempotency-key-required"' ]] || { echo "a command from the app's own origin is refused" >&2; exit 1; }
[[ $(command_code "$next") == '"code":"idempotency-key-required"' ]] || { echo "a command from web-next's own origin is refused" >&2; exit 1; }
[[ $(command_code http://other.example "$base") == '"code":"cross-origin"' ]] || { echo "a command from another site is not refused" >&2; exit 1; }
[[ $(command_code "$base" "$next") == '"code":"cross-origin"' ]] || { echo "web's origin is let through on web-next's port" >&2; exit 1; }
# A rebuilt api can come back with a new IP; the proxy must reach it without a restart (#91).
# Docker hands a recreated container its old address when it's free, so placeholders take that
# freed address first, and the check refuses to pass unless api's IP really changed.
api_ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q api)"; }
network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}' "$(docker compose ps -q api)")
old_ip=$(api_ip)
docker compose rm --stop --force api >/dev/null 2>&1
# Docker may hand the freed address to any new container, so placeholders start until one holds it.
placeholders=()
trap 'rm -f "$jar"; ((${#placeholders[@]})) && docker rm --force "${placeholders[@]}" >/dev/null 2>&1' EXIT
for _ in $(seq 10); do
  placeholders+=("$(docker run --detach --rm --network "$network" nginx:1.29)")
  [[ $(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "${placeholders[-1]}") == "$old_ip" ]] && break
done
docker compose up --detach --no-deps --wait --wait-timeout 120 api
[[ $(api_ip) != "$old_ip" ]] || { echo "api kept $old_ip, so the check below would prove nothing" >&2; exit 1; }
health=$(curl --fail --silent --show-error "${retry[@]}" "$base/api/v1/health")
[[ $health == '{"status":"ok"}' ]] || { echo "the proxy lost api after it moved: $health" >&2; exit 1; }
echo "stack is up: $base"
