#!/usr/bin/env bash
# The prod-mode browser tests (#185, #186): the @prod specs against the running stack, out of demo
# mode. Run after `pnpm stack:smoke` (CI runs it after `pnpm test:e2e`):
#   pnpm test:e2e:prod
# It recreates api with DEMO_MODE=false, creates two workspaces with an administrator each through
# `pnpm auth:bootstrap` (one password, generated for this run and typed at its prompt, never stored),
# runs the specs with them, and puts api back as .env has it. Each run's workspaces and accounts
# are new and stay in the dev database: they are test data.
# That test api also allows far more sign-in failures from one address than the default 30 in 15
# minutes (#225): every run adds about 15 from the browser's address, so runs close together would
# refuse each other. The per-username limit (5), which the throttle specs check, stays as it is.
set -euo pipefail
cd "$(dirname "$0")/.."

run="$(date +%Y%m%d%H%M%S)-$RANDOM"
password=$(node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))")
# GitHub Actions blanks the password wherever a step would print it.
[[ -n ${GITHUB_ACTIONS:-} ]] && echo "::add-mask::$password"

restore() { docker compose up --detach --force-recreate --wait api >/dev/null 2>&1 || echo "api did not come back: run docker compose up -d api" >&2; }
trap restore EXIT
DEMO_MODE=false SIGN_IN_ADDRESS_FAILURES=100000 docker compose up --detach --force-recreate --wait api

bootstrap() {
  TERMINAL_ANSWER="$password" python3 e2e/scripts/with-terminal.py \
    bash scripts/auth-bootstrap.sh dev --workspace "$1" --username "$2" --display-name "$3"
}
bootstrap "E2E North $run" "e2e.admin-n.$run" "E2E Admin North"
bootstrap "E2E South $run" "e2e.admin-s.$run" "E2E Admin South"

E2E_ADMIN_USERNAME="e2e.admin-n.$run" \
  E2E_ADMIN_PASSWORD="$password" \
  E2E_ADMIN_WORKSPACE="E2E North $run" \
  E2E_SECOND_ADMIN_USERNAME="e2e.admin-s.$run" \
  E2E_SECOND_ADMIN_PASSWORD="$password" \
  pnpm --filter @shearpath/e2e test:e2e:prod "$@"
