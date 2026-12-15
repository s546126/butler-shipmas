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

1. Text Butler `arrival setup` (or `arrive key Mom` to show your name). Butler replies in the chat with the **Butler Arrival** Shortcut; tap it to add it. Nothing to copy or paste.
2. In **Shortcuts → Automation → New → Arrive**, pick your usual store, choose **Run Immediately** and run **Butler Arrival**.
3. On arrival the Shortcut texts Butler `📍 Arrived` from your own phone (edit it to `📍 Arrived at Costco` to name the store). Butler tells the rest of the family, e.g. "Mom is at Costco. Reply with anything to add in the next 30 min." plus the current list. Their replies (e.g. `milk`, `need bread`) go on the list and you receive the update.

Butler sends the Shortcut file only when you ask, at most once a week, and never again after your first arrival. Text `resend shortcut` to get it again (for a new phone). Reply `STOP` to stop receiving broadcasts.

### 设置 iPhone 快捷指令（中文）

1. 给 Butler 发「到店设置」（想让家人看到称呼就发「到店设置 妈妈」）。Butler 直接在对话里回「Butler 到店通知」快捷指令，点一下安装，不用复制粘贴。
2. **快捷指令 → 自动化 → 新建 → 到达**，选你常去的店，选「立即运行」，运行「Butler 到店通知」。
3. 到店时，快捷指令从你自己的手机给 Butler 发「📍 到店了」（想写店名可改成「📍 到 Costco 了」）。家里其他人会收到「妈妈到 Costco 了，要带什么直接回这条（30 分钟内有效）」和当前清单；他们回复的东西（例如「牛奶」「要买面包」）会加进清单，并把标明谁加的最新清单发给你。

快捷指令文件只在你要的时候发，一周最多一次；收到过你的第一次到店消息后就不再主动发。换手机回「重发快捷指令」。回 `STOP` 不再接收广播。

### Limits and privacy

- Only the store name is sent. Coordinates are neither requested nor stored.
- The Shortcut is one signed file for everyone. It holds no key, link or personal data: Butler knows who arrived from the sender of the `📍` text. Members who already have an arrival link (`/a/<code>`) or an older signed key can keep using it; getting the Shortcut retires older keys, and `revoke arrive key` cancels links and keys at once. Link pages are `noindex` and `no-store`, and link codes are stored only as keyed hashes.
- Linq chat ids are sealed with a Worker secret; phone numbers stay pseudonymous.
- One broadcast per household per 15 minutes. Every broadcast text and shopper update counts against the same daily cap as model calls (`PREVIEW_LLM_DAILY`, 300).
- The web demo's **Simulate arriving** button plays out the same flow for a sample family without texting anyone.

## What's in this repository

This is a source snapshot of the Cloudflare Worker that serves butler.vvtao.app, published for the event judges.

- `src/event.ts`: entry point for butler.vvtao.app.
- `src/sandbox.ts`: Linq webhook for the event line, shared checklist and live activity.
- `src/sandbox-page.ts`: companion page and the web demo (`POST /api/brain`).
- `src/arrive-broadcast.ts`, `src/arrive-page.ts`, `src/preview-guard.ts`: arrival broadcast, the Shortcut sent in the chat, older arrival links (`/a/<code>`) and the shared daily cap.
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
