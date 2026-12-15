#!/bin/sh
# Read-only checks on the OPC host, no app password or household queries.
set -eu
cd "$(dirname "$0")"
db=butler-pg16-stage
test "$(docker inspect -f '{{.State.Health.Status}}' "$db")" = healthy
test "$(docker port "$db")" = '5432/tcp -> 127.0.0.1:55436'
systemctl --user is-active --quiet cloudflared-butler-pg16-stage.service
test "$(stat -c %a tunnel.token)" = 600
openssl s_client -starttls postgres -connect 127.0.0.1:55436 -verify_ip 127.0.0.1 \
  -verify_return_error -CAfile ca.pem -brief </dev/null
docker exec -i -u postgres "$db" sh -ec 'test -r "$PGDATA/server.crt"; cat "$PGDATA/server.crt"' |
  openssl x509 -noout -enddate -checkend 2592000
docker exec -i -u postgres "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d butler_stage <<'SQL'
BEGIN READ ONLY;
DO $check$
BEGIN
  IF current_database() <> 'butler_stage' OR current_setting('server_version_num')::int / 10000 <> 16
     OR current_setting('ssl') <> 'on'
     OR (SELECT count(*) FROM pg_tables WHERE schemaname='public') <> 22
     OR EXISTS (SELECT 1 FROM pg_hba_file_rules WHERE error IS NOT NULL)
     OR (SELECT count(*) FROM pg_hba_file_rules WHERE type <> 'local') <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_hba_file_rules WHERE type='hostssl'
         AND database=ARRAY['butler_stage'] AND user_name=ARRAY['butler_app']
         AND auth_method='scram-sha-256')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='butler_app' AND rolcanlogin
         AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
     OR has_database_privilege('butler_app',current_database(),'CREATE,TEMP')
     OR has_schema_privilege('butler_app','public','CREATE')
     OR EXISTS (SELECT 1 FROM pg_tables t CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
          WHERE t.schemaname='public' AND NOT has_table_privilege('butler_app',format('public.%I',t.tablename),p))
  THEN RAISE EXCEPTION 'Unexpected PostgreSQL staging configuration'; END IF;
END
$check$;
COMMIT;
SQL
echo "Butler PG16 stage checks passed"
df -h .
