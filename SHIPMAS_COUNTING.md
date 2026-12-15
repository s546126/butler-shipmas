# Merry Shipmas 2026 · Linq

The optional Cloudflare Worker secret `MS_INGEST_KEY` belongs to Butler's project
`butler-b34b60`. Keep it out of the browser, source, shell arguments and logs.
Supply it through Cloudflare's secret prompt when staging a version and check the
version and bindings before deploying. Removing the binding disables the counter.

Only a successful direct text reply in the signed Linq flow is eligible. The
existing event table filters webhook retries. The event service deduplicates
repeated activity by its prescribed HMAC-SHA256 pseudonym (first 12 bytes in
hex). Keep the same key during the event. The recipient receives the ingest key
for authentication, so treat the identifiers as pseudonyms, not anonymous data.
No plaintext sender, message, chat or household is included. No historical
backfill, group messages, votes, mock messages, scheduled reminders or web visits.
Reporting stops at the published score lock, 24 December 2026 at 12:00 UTC.
Remove the secret after the event. No schema migration or new data store.

Run `npm run check` and `npm test` in worker. The signed webhook tests use
fictional senders and intercept outbound requests. Confirm live counts only
from genuine eligible usage in the organizer dashboard. A saved sponsor proof
and a deployed secret do not establish that any outside user was counted.
