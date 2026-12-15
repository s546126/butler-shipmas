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

1. Text Butler `arrive key` followed by your name, e.g. `arrive key Mom`. Butler replies with one line: `Your arrival link: https://butler.vvtao.app/a/Kx7pQ2mN9rTb Open it and follow the steps.`
2. Open the link. The page already knows who you are and who in your family can be reached. Copy your arrival URL (`…/a/<code>/arrive`), tap **Add the Shortcut** and paste it when asked. Or make one **Get Contents of URL** action yourself with that URL and method **POST**.
3. In **Shortcuts → Automation → New → Arrive**, pick your usual store, choose **Run Immediately** and run **Butler Arrival**. **Test arrival** on the page texts no one; it shows who would be told.

The store name is optional: add `?store=Costco` to the URL, or send JSON `{"store":"Costco"}`. Without it the text says "the store". When you arrive, the rest of the family gets "Mom is at Costco. Reply with anything to add in the next 30 min." plus the current list. Their replies (e.g. `milk`, `need bread`) go on the list and you receive the update.

The link is the credential. Text `revoke arrive key` to cancel it at once, then `arrive key` for a new one. Reply `STOP` to stop receiving broadcasts.

### 设置 iPhone 快捷指令（中文）

1. 给 Butler 发「到店口令 你的称呼」，例如「到店口令 妈妈」。Butler 只回一行：「你的到店链接：https://butler.vvtao.app/a/Kx7pQ2mN9rTb 点开照着设置」。
2. 点开链接，页面已认出你是谁、家里谁能收到。复制到店网址（`…/a/<短码>/arrive`），点「添加快捷指令」并在导入时粘贴；或者自己加一个「获取 URL 内容」，填这个网址，方法选 **POST**。
3. **快捷指令 → 自动化 → 新建 → 到达**，选你常去的店，选「立即运行」，运行「Butler 到店通知」。页面上的「测试到店」不发短信，只显示会通知谁。

店名可选：网址末尾加 `?store=Costco`，或发 JSON `{"store":"Costco"}`；不填就写「到超市了」。到店时，家里其他人会收到「妈妈到 Costco 了，要带什么直接回这条（30 分钟内有效）」和当前清单。他们回复的东西（例如「牛奶」「要买面包」）会加进清单，并把标明谁加的最新清单发给你。

链接就是凭证，别转发给别人。发「撤销到店口令」立即作废，再发「到店口令」换新的。回 `STOP` 不再接收广播。

### Limits and privacy

- Only the store name is sent. Coordinates are neither requested nor stored.
- Each member's link code is 12 random base62 characters. Butler stores only its keyed hash (plus the code sealed with a Worker secret, so asking again sends the same link), never logs it, rate-limits link requests by IP and by link, and serves the page with `noindex` and `no-store`. Getting a link cancels any older signed key; older keys still work with `POST /api/arrive {token, store}` until then.
- Linq chat ids are sealed with a Worker secret; phone numbers stay pseudonymous.
- One broadcast per household per 15 minutes. Every broadcast text and shopper update counts against the same daily cap as model calls (`PREVIEW_LLM_DAILY`, 300).
- The web demo's **Simulate arriving** button plays out the same flow for a sample family without texting anyone.

## What's in this repository

This is a source snapshot of the Cloudflare Worker that serves butler.vvtao.app, published for the event judges.

- `src/event.ts`: entry point for butler.vvtao.app.
- `src/sandbox.ts`: Linq webhook for the event line, shared checklist and live activity.
- `src/sandbox-page.ts`: companion page and the web demo (`POST /api/brain`).
- `src/arrive-broadcast.ts`, `src/arrive-page.ts`, `src/preview-guard.ts`: arrival broadcast, per-member arrival links (`/a/<code>`) and the shared daily cap.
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
