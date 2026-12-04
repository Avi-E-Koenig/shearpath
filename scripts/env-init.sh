#!/usr/bin/env bash
# Writes random local passwords to .env for every secret it doesn't have yet, so a new secret
# reaches an existing .env too. No credential lives in a committed file, not even a local
# default (ADR 0021); CI and deploys set the same names from GitHub secrets. Other lines in
# .env, such as the release App's ids, are left alone.
set -euo pipefail
cd "$(dirname "$0")/.."

# Hex, so the values need no escaping in URLs or SQL.
pw() { node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))"; }

umask 077
# Every checkout of this repository shares one Compose project (`name: shearpath`), so one
# PostgreSQL volume, whose superuser password is fixed when the volume is first created. A git
# worktree therefore links its .env to the main checkout's, so all of them use the same passwords;
# the loop below then writes through the link. An existing .env is left as it is.
if [[ ! -e .env && ! -L .env ]]; then
  main=$(git worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')
  if [[ -n $main && $main != "$(pwd -P)" ]]; then
    ln -s "$main/.env" .env
    echo "linked .env to the main checkout's: $main/.env"
  fi
fi
touch .env
# A file without a final newline would glue the first new line onto its last one.
if [[ -s .env && $(tail -c1 .env) != '' ]]; then echo >> .env; fi
added=()
for name in POSTGRES_PASSWORD MIGRATOR_DB_PASSWORD APP_DB_PASSWORD EVENTS_DB_PASSWORD SOLVER_DB_PASSWORD AUTH_DB_PASSWORD READONLY_DB_PASSWORD; do
  if ! grep -q "^$name=." .env; then
    echo "$name=$(pw)" >> .env
    added+=("$name")
  fi
done
if ((${#added[@]})); then echo "wrote new local passwords to .env: ${added[*]}"; fi
# Local runs are the demo (ADR 0022): the api's DEMO_MODE defaults to off. Not a secret; a line
# already there, on or off, is left as it is.
if ! grep -q '^DEMO_MODE=' .env; then
  echo 'DEMO_MODE=true' >> .env
  echo "turned on DEMO_MODE in .env"
fi
# The local stack serves plain http, where a Secure cookie isn't kept everywhere; the session cookie
# is Secure unless this says otherwise (docker-compose.yml), as staging and prod need. Same rule:
# a line already there is left as it is.
if ! grep -q '^SESSION_COOKIE_SECURE=' .env; then
  echo 'SESSION_COOKIE_SECURE=false' >> .env
  echo "turned off SESSION_COOKIE_SECURE in .env (local http)"
fi
