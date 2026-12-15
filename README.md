# Butler · Merry Shipmas 2026

Last egg? Text Butler. Text "Out of eggs" and it lands on your family's shared shopping list. At the store, anyone who shares the list can check it, and "Bought 12 eggs" takes it off. No app, no login.

Built for Merry Shipmas 2026, Linq challenge "One Text Away".

- Live: <https://butler.vvtao.app>
- Text START to **+1 (415) 294-6273** (Linq sandbox, please use sample groceries). INVITE shares your list; STOP opts out.
- No phone? The home page has a web demo. Tap the examples or type your own, e.g. "Bought 2 cartons of milk and a bag of rice".

## Arrival broadcast · 到店广播

When one family member arrives at a store, Butler texts the rest of the household so they can add what they need. For 30 minutes their replies go on the shared list, and the shopper gets the updated list showing who added what.

**Linq trial rule:** the event number can only text people who have messaged it first. Each family member must text Butler `START` (or anything) once before they can receive a broadcast. Members who texted before this feature launched need to send one more message. Butler never works around this.

### Set up the iPhone Shortcut (English)

1. Text Butler `arrive key` followed by your name, e.g. `arrive key Mom`. Butler replies with a key that belongs to you.
2. On iPhone open **Shortcuts → Automation → + → Arrive**. Choose your usual store and select **Run Immediately**.
3. Add the action **Get Contents of URL**. Set the URL to `https://butler.vvtao.app/api/arrive`, Method **POST** and Request Body **JSON**. Add two Text fields: `token` = your key and `store` = the store name (e.g. `Costco`).
4. When you arrive, the rest of the family gets "Mom is at Costco. Reply with anything to add in the next 30 min." plus the current list. Their replies (e.g. `milk`, `need bread`) go on the list and you receive the update.

Text `revoke arrive key` to cancel a key, then `arrive key` for a new one. Reply `STOP` to stop receiving broadcasts.

### 设置 iPhone 快捷指令（中文）

1. 给 Butler 发「到店口令 你的称呼」，例如「到店口令 妈妈」，会收到一串只属于你的口令。
2. iPhone 打开 **快捷指令 → 自动化 → + → 到达**，选你常去的超市，并选 **立即运行**。
3. 添加操作 **获取 URL 的内容**：URL 填 `https://butler.vvtao.app/api/arrive`，方法 **POST**，请求体 **JSON**，加两个文本字段：`token` = 你的口令，`store` = 店名（例如 `Costco`）。
4. 到店时，家里其他人会收到「妈妈到 Costco 了，要带什么直接回这条（30 分钟内有效）」和当前清单。他们回复的东西（例如「牛奶」「要买面包」）会加进清单，并把标明谁加的最新清单发给你。

发「撤销到店口令」可作废口令，再发「到店口令」换新的。回 `STOP` 不再接收广播。

### Limits and privacy

- Only the store name is sent. Coordinates are neither requested nor stored.
- Each member's key is signed by the Worker and revocable. Linq chat ids are sealed with a Worker secret; phone numbers stay pseudonymous.
- One broadcast per household per 15 minutes. Every broadcast text and shopper update counts against the same daily cap as model calls (`PREVIEW_LLM_DAILY`, 300).
- The web demo's **Simulate arriving** button plays out the same flow for a sample family without texting anyone.

## What's in this repository

This is a source snapshot of the Cloudflare Worker that serves butler.vvtao.app, published for the event judges.

- `src/event.ts`: entry point for butler.vvtao.app.
- `src/sandbox.ts`: Linq webhook for the event line, shared checklist and live activity.
- `src/sandbox-page.ts`: companion page and the web demo (`POST /api/brain`).
- `src/arrive-broadcast.ts`, `src/preview-guard.ts`: arrival broadcast (`POST /api/arrive`), arrival keys and the shared daily cap.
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
