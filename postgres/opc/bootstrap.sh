#!/bin/sh
# Run once as the OPC user with Docker access, inside the staging directory.
set -eu
umask 077
cd "$(dirname "$0")"
test -r 001_schema.sql
test ! -e ca.pem
test "$(df -Pk . | awk 'NR==2 {print $4}')" -gt 3145728
if docker volume inspect butler-pg16-stage_data >/dev/null 2>&1 ||
   docker inspect butler-pg16-stage >/dev/null 2>&1; then
  echo "Refusing to initialize over an existing container or volume" >&2
  exit 1
fi
tmp=$(mktemp -d /dev/shm/butler-stage.XXXXXXXX)
trap 'rm -f "$tmp/ca.key" "$tmp/server.key" "$tmp/server.csr" "$tmp/server.crt" "$tmp/ext"; rmdir "$tmp"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 730 \
  -subj /CN=Butler-PG16-stage-CA -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout "$tmp/ca.key" -out ca.pem
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -subj /CN=localhost -keyout "$tmp/server.key" -out "$tmp/server.csr"
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'extendedKeyUsage=serverAuth' \
  'subjectAltName=IP:127.0.0.1,DNS:localhost,DNS:butler-pg16-stage' > "$tmp/ext"
openssl x509 -req -in "$tmp/server.csr" -CA ca.pem -CAkey "$tmp/ca.key" \
  -set_serial "0x$(openssl rand -hex 16)" -days 365 -extfile "$tmp/ext" -out "$tmp/server.crt"
openssl verify -CAfile ca.pem -verify_ip 127.0.0.1 "$tmp/server.crt"
tar -C "$tmp" -cf - server.crt server.key | docker compose run --rm -T --no-deps db sh -euc '
  test ! -e "$PGDATA/PG_VERSION"
  initdb -D "$PGDATA" -E UTF8 --locale=C --auth-local=peer --auth-host=reject --data-checksums
  cd "$PGDATA"
  tar -xf -
  chmod 600 server.key
  printf "%s\n" "local all postgres peer" "hostssl butler_stage butler_app samenet scram-sha-256" >pg_hba.conf
'
docker compose up -d --wait --wait-timeout 90 db
sql() { docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -q -U postgres -d "$1"; }
sql postgres <<'SQL'
CREATE DATABASE butler_stage;
CREATE ROLE butler_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 16;
REVOKE ALL ON DATABASE butler_stage FROM PUBLIC;
GRANT CONNECT ON DATABASE butler_stage TO butler_app;
ALTER ROLE butler_app SET statement_timeout='15s';
ALTER ROLE butler_app SET idle_in_transaction_session_timeout='20s';
ALTER ROLE butler_app SET temp_file_limit='16MB';
SQL
sql butler_stage <001_schema.sql
sql butler_stage <<'SQL'
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO butler_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_app;
COMMIT;
SELECT count(*) AS table_count FROM pg_tables WHERE schemaname='public';
SQL
openssl s_client -starttls postgres -connect 127.0.0.1:55436 -verify_ip 127.0.0.1 \
  -verify_return_error -CAfile ca.pem -brief </dev/null
