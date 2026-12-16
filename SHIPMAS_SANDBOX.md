# Butler · Merry Shipmas sandbox

[butler.vvtao.app](https://butler.vvtao.app/) is the only public entry.
The `butler` Worker runs `src/event.ts`. Its public hostname serves the
event and has no D1, household login, AI or scheduled delivery.
The legacy webhook returns 410. The two old preview Workers
`vvtao-butler-shipmas-demo` and `butler-shipmas-linq` serve only
`src/event-redirect.ts`. Redirects keep just the language and use an
explicit fragment to prevent forwarding private URL fragments.

## Release from worker/

The checked-in `wrangler.jsonc` is the **SMS-off** fallback. For a live release
verify the OPC stage binding and the three sandbox secrets below, then run
`node scripts/event-config.mjs`. Use `wrangler versions upload --config
wrangler.event.local.jsonc`. Check the new version's bindings, deploy the
reviewed version to `butler`, then verify the health and summary endpoints.
Do not use a bare deploy command to update the live site. No scheduler is
needed. Only apply trigger changes after verifying the single Butler route.

For each alias, upload with `wrangler versions upload --config
wrangler.sandbox.jsonc --name <alias>` then deploy that version on the named
alias. Preserve the existing hostnames and routes. Never publish the legacy
static bundle to either alias. For a reversible fallback restore the previous
version of the affected Worker from Cloudflare. The former household service
is separate, requires its original bindings and scheduler, and must not share
a trial line or a trial database.

## Arrival broadcast

Over iMessage, texting `arrival setup` (or `到店设置`) walks through name, store and zip code, then sends the member a Shortcut signed for them on the Mac signer. On arrival it texts Butler `📍 …` and Butler texts the rest of the household; replies within 30 minutes go on the list and the shopper gets the update. SMS and RCS chats get plain text only. See the [arrival broadcast section](README.md#arrival-broadcast--到店广播) of the README.

## What to try

On the companion page, choose the five examples in sequence. Buying 12 eggs,
using 12, asking for the list and buying 6 leaves 6 in the kitchen. The
preview uses the existing kitchen example engine. The browser sends the
current message and up to twelve prior examples to `POST /api/brain` as JSON
with `message`, `history` and `lang` (one of the eight languages in `src/languages.json`). The reply is marked
`simulated`. Only the current tab holds the example history. It is discarded on
reset or reload. This test never sends texts or counts toward the Linq metric.

`GET /api/health` reports whether the SMS configuration is complete, without
making a provider call. This does not verify actual delivery.
`GET /api/turns` shows up to five successful trial replies in chronological
order across conversations. It maps a closed set of action codes to summary
pairs and never returns message text, items, handles, dates, invite codes or
identifiers. It starts empty. A web preview does not add a turn.

## Activate only the event line

1. Finish the [event signup](https://linqapp.com/s/events/merry-shipmas) and
   verify the issued line, sandbox account, allowed testers and actual quota
   in Linq. The signup verification phone is private. Only the assigned
   **service** line belongs in the public `SANDBOX_LINE` binding (E.164).
2. Keep the separate [OPC staging database](postgres/README.md) dedicated to
   fictional trial groceries. Never import a household snapshot into it while
   it serves the event. Use its private, uncached Hyperdrive as `HYPERDRIVE`.
   The Worker also checks the database name and role. The release script
   reads only the binding ID from ignored `wrangler.opc.local.jsonc` and
   writes a separate ignored config.
3. In the event environment subscribe only the assigned line to
   `message.received` and `poll.vote.added` at `https://butler.vvtao.app/linq/event/webhook?version=2026-02-03`.
   See [Linq webhooks](https://docs.linqapp.com/channel/imessage/guides/webhooks/).
   Put the **sandbox** API key and signing secret in Worker secrets
   `SANDBOX_LINQ_API_KEY` and `SANDBOX_LINQ_WEBHOOK_SECRET`. Use a separate random
   `SANDBOX_MEMBER_KEY` of at least 32 bytes for stable member HMACs.
   Never include secrets in source, arguments, screenshots or logs.
   If enabled, [event counting](SHIPMAS_COUNTING.md) requires this project's
   `MS_INGEST_KEY`. Do not rotate the organizer key just to test a new Worker.
4. Set `SANDBOX_ENABLED` to the string `true` only after the above checks.
   Verify the HTTPS page and its real START link before changing any contest
   proof or live URL. The link and webhook turn off after January 1, 2027 PT.
   The dashboard initially showed December 21, earlier than the event page.
   Confirm the actual expiry with Linq. If allocation ends earlier disable
   messaging and remove the public line. Turn the flag off to stop earlier.
   Disable the sandbox subscription and remove its secrets after the event.
5. With consenting testers and a working line, try START, Out of eggs, INVITE.
   The second person texts JOIN with that trial code, then Shopping list and
   Bought 12 eggs. The first person should see an empty list. JOIN shares the
   trial household, including existing groceries when joining from a solo
   trial. Use fictional items. STOP suppresses further replies until START.
   No other family member receives an automatic notification.

## Checks and limits

Run `npm run check`, `npm test` and a sandbox Wrangler dry-run. The signed
entry tests intercept all provider requests. For the PG-specific trial
test, use a disposable PG 16 server on loopback with a fresh `butler_stage`
database, `postgres/001_schema.sql`, a local-only fixture role `butler_app`
with password `local-test-only`, table DML and sequence usage. Set
`BUTLER_SANDBOX_LOCAL_PG_PORT` to its temporary port only.
Event deduplication and grocery mutations commit together. Linq delivery
occurs after commit and is not retried automatically on an ambiguous failure.
Only replies accepted by Linq enter the summary feed or reach the optional
counter. The real sender stays in memory for that request. The trial stores
pseudonymous members and grocery data. Its public feed contains action
summaries, not literal dialogue. Check organizer acceptance, the separate
web analytics snippet, peer feedback and actual iPhone delivery before
claiming qualification.

## iPhone setup

At /?lang=zh#sc-install (or any supported language), choose an optional store
and save Butler.vcf with confirmation. The page keeps the name in memory and
only copies it on request. The same two signed templates can be reused for
several branches. Open the downloaded files in Shortcuts. Pair them with
Arrive and Leave for the same branch and radius on the iPhone. Allow location
and notifications when prompted. Try running after confirmation first.

Arrive opens the public home page with a local #at-store fragment. Tap the
list request and review the SMS before sending. This resolves the current
event number at use time and requests the full family list. No store or
coordinates go to Butler. Leave only shows a local reminder. Take any photo
manually. Nothing uploads or changes the list. Disable the automations after
the trial. Remove the contact if the temporary service number is retired.

Run `node scripts/event-shortcuts.mjs --sign` on a Mac to build missing files.
Pass `--replace` to refresh existing files after editing the templates.
The Apple signing service validates a copy of each public workflow. No
private store names or credentials belong in these files. Confirm import,
the two map triggers, notifications while locked and SMS drafts on a physical
iPhone before claiming device validation.

## Private checklist

Text “Export shopping list” or “导出采购清单”. The first reply contains a
ten-minute private link; a poll and numbered replies optionally filter by
store. In Linq, include poll.vote.added on the existing signed event subscription.
A null owner on a vote still requires the saved poll, option, sender and chat.
STOP revokes links. Checking boxes is local until explicit confirmation; sync
removes matching items from the shared list without adding stock. The homepage
demo uses samples only. The legacy household /export endpoint stays disabled.
