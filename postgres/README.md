# PostgreSQL on OPC

Butler staging uses a dedicated PostgreSQL 16 container on OPC.
The PG entry point is `src/opc.ts`. Its only storage binding is
`HYPERDRIVE`. A missing binding fails closed. `wrangler.opc.jsonc` is a
non-public staging template with a placeholder ID, no routes, no real Linq
credentials and no cron. The [event deployment](../SHIPMAS_SANDBOX.md) uses this PG stage exclusively. Household D1 is detached. Both
implement the same member, household, trip, export and receipt logic.

## Local verification

From `worker/` with Node 24 and Docker, run `npm ci`, `npm run check`,
`npm test` and `npm run test:pg`. The last command starts a disposable
PostgreSQL 16 on loopback with temporary storage. It builds the real PG Worker,
runs signed messages in workerd with a local Hyperdrive binding and mock
delivery, races two household members and exercises revocation, OAuth link
codes, inventory, export and rollback. A separate disposable database tests the
offline import. No cloud token, real phone, real database URL or D1 export is needed.

## Private staging on OPC

The Compose project and container share the name `butler-pg16-stage`. The
database `butler_stage` uses the persistent volume `butler-pg16-stage_data`.
Only the host's `127.0.0.1:55436` maps to port
5432. An outbound tunnel, TCP Workers VPC service and Hyperdrive configuration
are each named `butler-opc-pg16-stage`. No public DNS or inbound firewall
rule is needed. Keep the three resources separate from other applications.

### Check an existing installation

On OPC run `cd ~/butler-pg16-stage && sh verify.sh`. This checks Docker
health, the host bind address, tunnel process, origin certificate (including
the next 30 days), schema, HBA rules and app privileges. It reads no user
tables. Check the tunnel is healthy with `npx wrangler tunnel list` on the
operator machine. Check the matching service and Hyperdrive IDs with
`npx wrangler vpc service list`, `npx wrangler vpc service get <service-id>`,
`npx wrangler hyperdrive list` and `npx wrangler hyperdrive get <id>`.
Check the TLS mode, CA, database, role, service ID and disabled cache.

Stop and restart only this project with `docker compose stop db` and
`docker compose start db` in its directory. Manage the tunnel separately
with `systemctl --user status cloudflared-butler-pg16-stage.service`.
Preserve the Docker volume and keep the directory private. The database has
no scheduled backups in staging. Check host disk headroom before loading
any data. The WAL setting controls checkpoint frequency. Storage can grow beyond it.
Before production, allocate adequate space and test a backup restore.

### Bring up a fresh stage

1. On Linux with Docker Compose, OpenSSL and cloudflared, create the private
   directory `~/butler-pg16-stage` (0700). Copy `001_schema.sql` and the
   files in `opc/` into it, all at the same level. Run `sh bootstrap.sh`
   once, on a host without this volume or container. It uses the pinned
   official PG16 image and enables data checksums. The app login starts
   without a password. Only the OS user postgres can administer the database
   over the local socket. Use `docker exec -it -u postgres butler-pg16-stage
   psql -X -U postgres -d butler_stage` for maintenance.
2. Create a dedicated tunnel with `npx wrangler tunnel create
   butler-opc-pg16-stage`. In the private directory on an authenticated OPC
   host, use `umask 077`, `cloudflared tunnel token <new-tunnel-id> >
   tunnel.token` and `printf '{}\n' > tunnel.yml`. Install the supplied
   service in `~/.config/systemd/user/`, run `systemctl --user daemon-reload`
   then `systemctl --user enable --now cloudflared-butler-pg16-stage.service`.
   Verify user lingering for restart after reboot. Do not publish a hostname.
3. Upload **only** the public `ca.pem` with `wrangler cert upload
   certificate-authority`. Follow the [Workers VPC instructions](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database-vpc/)
   with `--type tcp --tcp-port 55436 --app-protocol postgresql --ipv4 127.0.0.1`,
   the dedicated tunnel ID, `--cert-verification-mode verify_full` and
   `--certificate-authority <ca-id>`. The private issuing key is discarded.
   Replace the CA and server certificate together before the one-year
   server certificate expires. Recheck TLS after any rotation.
4. Provision a unique random password for `butler_app` using psql
   `\password butler_app` or a securely generated SCRAM verifier. Configure
   Hyperdrive with that password, the VPC service ID, `butler_stage`,
   `butler_app`, an origin connection limit of 8 and query caching disabled.
   Keep secrets out of process arguments, logs, deployment files and Git.
   Run `sh verify.sh` on OPC.
5. In `worker/`, copy `wrangler.opc.jsonc` to ignored
   `wrangler.opc.local.jsonc` and set the Hyperdrive ID. To test through
   the actual private link set `remote: true` on that binding during
   [local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/).
   This writes to the remote stage. Use only synthetic senders with the
   local mock transport and a throwaway webhook signing key. Verify the
   signed POST to `/webhook`, duplicate event handling and a read after a
   purchase. Remove only the fixtures created by the test. Keep mock and
   signing settings out of the deployment. Use the explicit staging config
   for any staging deploy and check that Wrangler lists no public targets.
   The deployed stage has no Linq secrets, cron jobs, preview URLs or routes.

## Offline transfer and cutover

Use a **private offline SQLite snapshot** of the Worker tables from D1
migration 0004 or later. A D1 SQL dump needs to be restored to a separate
SQLite file first. Use an approved secret mechanism to supply the owner
connection as `BUTLER_PG_IMPORT_URL` in the operator environment. Keep snapshots,
connection strings and personal information out of logs and version control.

- `node postgres/import.mjs /private/path/snapshot.sqlite` rehearses, verifies
  row counts and rolls back, including the identity sequence restarts.
- `node postgres/import.mjs /private/path/snapshot.sqlite --apply` commits
  only to an empty dedicated target after explicit migration approval. It takes
  exclusive locks. An unexpected schema or conflict aborts the entire transaction.
- The import preserves member and household IDs, opt-outs, stock, list IDs and
  order, purchase batches, reminders, plans, favorites, messages, inventory logs
  and webhook deduplication. It skips sessions, links, device grants, trip leases,
  menus of pending choices and temporary export tokens. Pair again after cutover.
  Browser-private receipts stay on their device.

Quiesce inbound writes and cron before a final snapshot. Drain in-flight tasks,
verify per-table counts and representative household totals, then switch only
the intended Worker using a reviewed release configuration with its existing
non-database bindings and one scheduler. Do not use the staging template for
live traffic. Preserve the original D1 database and prior version. Before any
new PG writes, revert to the recorded D1 version if validation fails. After
new writes, pause and reconcile changes before any rollback. Never enable
both backends for concurrent production writes.
