#!/usr/bin/env bash
# Start PostgreSQL 18, recreate the test database and migrate it with dbmate.
# Test databases are fixtures, not environments (ADR 0019), so this runs unattended.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh

docker compose up -d --wait postgres nginx

psql_admin() {
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

psql_admin -q < db/roles.sql
psql_admin -q -c 'DROP DATABASE IF EXISTS shearpath_test WITH (FORCE)'
docker compose run --rm --no-deps dbmate create
docker compose run --rm --no-deps dbmate up

# Login passwords are per environment, so they stay out of the migrations. Each statement is
# built with format(), so no quoted word follows the keyword for a secret scanner to misread.
psql_admin -q -v app="$APP_DB_PASSWORD" -v events="$EVENTS_DB_PASSWORD" -v readonly="$READONLY_DB_PASSWORD" <<'SQL'
SELECT format('ALTER ROLE %I PASSWORD %L', role_name, secret)
FROM (VALUES ('shearpath_app', :'app'), ('shearpath_events', :'events'), ('shearpath_readonly', :'readonly'))
  AS logins (role_name, secret)
\gexec
SQL
