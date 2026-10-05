#!/usr/bin/env bash
# Start PostgreSQL 18, recreate the test database and migrate it with dbmate.
# Test databases are fixtures, not environments (ADR 0019), so this runs unattended.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose up -d --wait postgres nginx

psql_admin() {
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

psql_admin -q < db/roles.sql
psql_admin -q -c 'DROP DATABASE IF EXISTS shearpath_test WITH (FORCE)'
docker compose run --rm --no-deps dbmate create
docker compose run --rm --no-deps dbmate up

# Login passwords are per environment, so they stay out of the migrations.
psql_admin -q -c "ALTER ROLE shearpath_app PASSWORD 'app'" -c "ALTER ROLE shearpath_events PASSWORD 'events'" \
  -c "ALTER ROLE shearpath_readonly PASSWORD 'readonly'"
