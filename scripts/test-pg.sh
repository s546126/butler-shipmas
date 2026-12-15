#!/bin/sh
set -eu
# Always create a separate disposable database. No URL or remote target accepted.
id=$(docker run --rm --detach --tmpfs /var/lib/postgresql/data:rw \
  --publish 127.0.0.1::5432 --env POSTGRES_DB=butler_test \
  --env POSTGRES_PASSWORD=local-test-only postgres:16-alpine)
trap 'docker stop -t 2 "$id" >/dev/null' EXIT
attempt=0
until docker exec "$id" pg_isready -h 127.0.0.1 -U postgres -d butler_test >/dev/null; do
  attempt=$((attempt+1))
  [ "$attempt" -lt 40 ] || exit 1
  sleep 1
done
run_sql() { docker exec -i "$id" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d butler_test; }
run_sql < postgres/001_schema.sql
run_sql <<'SQL'
CREATE ROLE butler_test LOGIN PASSWORD 'local-test-only';
GRANT USAGE ON SCHEMA public TO butler_test;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_test;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_test;
SQL
export BUTLER_TEST_PG_PORT=$(docker port "$id" 5432/tcp | cut -d: -f2)
test -n "$BUTLER_TEST_PG_PORT"
node_modules/.bin/vitest run --maxWorkers=1 tests/postgres.test.ts
run_sql <<'SQL'
CREATE DATABASE butler_import_test;
SQL
docker exec -i "$id" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d butler_import_test < postgres/001_schema.sql
node postgres/rehearsal.mjs
