# Butler · Merry Shipmas 2026

Last egg? Text Butler. Text "Out of eggs" and it lands on your family's shared shopping list. At the store, anyone who shares the list can check it, and "Bought 12 eggs" takes it off. No app, no login.

Built for Merry Shipmas 2026, Linq challenge "One Text Away".

- Live: <https://butler.vvtao.app>
- Text START to **+1 (415) 294-6273** (Linq sandbox, please use sample groceries). INVITE shares your list; STOP opts out.
- No phone? The home page has a web demo. Tap the examples or type your own, e.g. "Bought 2 cartons of milk and a bag of rice".

## What's in this repository

This is a source snapshot of the Cloudflare Worker that serves butler.vvtao.app, published for the event judges.

- `src/event.ts`: entry point for butler.vvtao.app.
- `src/sandbox.ts`: Linq webhook for the event line, shared checklist and live activity.
- `src/sandbox-page.ts`: companion page and the web demo (`POST /api/brain`).
- `src/parser.ts`, `src/understand.ts`: multilingual SMS parsing.
- `sandbox-assets/`: static files for the companion page.
- `tests/`: Vitest suites.

[SHIPMAS_SANDBOX.md](SHIPMAS_SANDBOX.md) explains how the event line is deployed and what to try.

## Run the tests

```sh
npm ci
npx vitest run
```

Secrets (Linq API key, webhook secret, database connection) live in Cloudflare and are not part of this repository.
