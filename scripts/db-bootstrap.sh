#!/usr/bin/env bash
# The per-cluster bootstrap (ADR 0020), run by the person who owns the cluster:
#   scripts/db-bootstrap.sh         the six roles and their passwords
#   scripts/db-bootstrap.sh <env>   the same, then the environment's database and its grants
# Safe to run again. Roles are cluster-wide, so every database on a cluster shares their
# passwords; staging and prod each have their own cluster (ADR 0014).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh

docker compose up --detach --wait postgres

psql_admin() {
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -qAt -U postgres "$@"
}

psql_admin -d postgres -f /bootstrap/roles.sql

# Each statement is built with format(), so no quoted word follows the keyword for a secret
# scanner to misread. The values reach psql through its stdin, not its command line.
{
  printf '\\set migrator %s\n\\set app %s\n\\set events %s\n\\set solver %s\n\\set auth %s\n\\set readonly %s\n' \
    "$MIGRATOR_DB_PASSWORD" "$APP_DB_PASSWORD" "$EVENTS_DB_PASSWORD" "$SOLVER_DB_PASSWORD" "$AUTH_DB_PASSWORD" "$READONLY_DB_PASSWORD"
  cat <<'SQL'
SELECT format('ALTER ROLE %I PASSWORD %L', role_name, secret)
FROM (VALUES
  ('shearpath_migrator', :'migrator'),
  ('shearpath_app', :'app'),
  ('shearpath_events', :'events'),
  ('shearpath_solver', :'solver'),
  ('shearpath_auth', :'auth'),
  ('shearpath_readonly', :'readonly')
) AS logins (role_name, secret)
\gexec
SQL
} | psql_admin -d postgres

if (($# == 0)); then
  echo "cluster bootstrapped: roles and passwords"
  exit 0
fi

db=$(env_database "$1")
# The name is checked by env_database, so it is safe in the statement text.
if [[ -z $(psql_admin -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$db'") ]]; then
  psql_admin -d postgres -c "CREATE DATABASE $db"
fi
psql_admin -d "$db" -f /bootstrap/database.sql
echo "cluster bootstrapped: roles, passwords and $db"
