#!/usr/bin/env bash
# Writes .env with random local passwords, once. No credential lives in a committed file,
# not even a local default (ADR 0021); CI and deploys set the same names from GitHub secrets.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -e .env ]]; then exit 0; fi

# Hex, so the values need no escaping in URLs or SQL.
pw() { node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))"; }

umask 077
cat > .env <<EOF
POSTGRES_PASSWORD=$(pw)
APP_DB_PASSWORD=$(pw)
READONLY_DB_PASSWORD=$(pw)
EOF
echo "wrote .env with new local passwords"
