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
touch .env
# A file without a final newline would glue the first new line onto its last one.
if [[ -s .env && $(tail -c1 .env) != '' ]]; then echo >> .env; fi
added=()
for name in POSTGRES_PASSWORD MIGRATOR_DB_PASSWORD APP_DB_PASSWORD EVENTS_DB_PASSWORD READONLY_DB_PASSWORD; do
  if ! grep -q "^$name=." .env; then
    echo "$name=$(pw)" >> .env
    added+=("$name")
  fi
done
if ((${#added[@]})); then echo "wrote new local passwords to .env: ${added[*]}"; fi
