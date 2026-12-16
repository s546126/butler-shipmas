# Butler · Merry Shipmas 2026

Last egg? Text Butler. Text "Out of eggs" and it lands on your family's shared shopping list. At the store, anyone who shares the list can check it, and "Bought 12 eggs" takes it off. No app, no login.

Built for Merry Shipmas 2026, Linq challenge "One Text Away".

- Live: <https://butler.vvtao.app>
- Text START to **+1 (415) 294-6273** (Linq sandbox, please use sample groceries). INVITE shares your list; STOP opts out.
- No phone? The home page has a web demo. Tap the examples or type your own, e.g. "Bought 2 cartons of milk and a bag of rice".

## Arrival broadcast · 到店广播

When one family member arrives at a store, Butler texts the rest of the household so they can add what they need. For 30 minutes their replies go on the shared list, and the shopper gets the updated list showing who added what.

### iMessage or plain SMS

Linq marks every inbound message with the transport it came over (`data.service` on `message.received`: `iMessage`, `RCS` or `SMS`). Butler offers Shortcut files and the set-up below only when that field says `iMessage`. Over SMS, RCS, or when the field is missing, Butler stays in a basic text mode: no files, no Shortcut prompts, and the welcome and help texts leave them out. Anyone can still text `📍 Arrived at Costco` by hand, and everyone receives broadcasts.

Linq 给每条入站消息标了渠道（`message.received` 的 `data.service`：`iMessage`、`RCS` 或 `SMS`）。只有确认是 `iMessage`，Butler 才发快捷指令文件和下面的设置引导；短信、RCS 或判断不了时，一律走纯文本基础模式：不发文件、不提快捷指令，欢迎语和帮助也不提。任何人都可以手动发「📍 到 Costco 了」，也都能收到广播。

### Set up (iPhone, English)

1. Text Butler `arrival setup`. It asks for your name, your store and a zip code. You can say it all at once: `arrival setup V Costco 94043` or `I'm V, Costco 94043`.
2. Butler replies with the three nearest stores (addresses from OpenStreetMap). Reply with a number, or send the store's address.
3. Within a few minutes Butler texts **your own Butler Arrival** Shortcut. Tap it to add it. Then in **Shortcuts → Automation → New → Arrive**, set the store's address, choose **Run Immediately** (iOS 17 or later) and run **Butler Arrival**.
4. On arrival the Shortcut checks it is within 500 m of the store, then texts Butler `📍 V arrived at Costco (Mountain View)` from your phone. Your family gets "V is at Costco. Reply with anything to add in the next 30 min." plus the list.

Text `resend shortcut` for a new phone, `quit setup` to leave set-up, `STOP` to stop all texts. When changing stores, delete the old automation and the old Shortcut.

### 设置（iPhone，中文）

1. 给 Butler 发「到店设置」。它会依次问称呼、店和邮编；也可以一句话说完：「到店设置 V Costco 94043」或「我是 V，Costco 94043」。
2. Butler 回最近的三家（地址来自 OpenStreetMap），回编号确认；都不对可以直接回店的地址。
3. 几分钟内 Butler 发来**你的专属**「Butler 到店通知」快捷指令，点一下安装。再到 **快捷指令 → 自动化 → 新建 → 到达**，位置填店的地址，选「立即运行」（iOS 17 及以上），运行「Butler 到店通知」。
4. 到店时快捷指令先确认离店 500 米以内，再从你的手机给 Butler 发「📍 V 到 Costco（Mountain View店）了」。家人收到「V 到 Costco 了，要带什么直接回这条（30 分钟内有效）」和清单。

换手机回「重发快捷指令」；设置途中回「取消」退出；回 `STOP` 不再接收任何短信。换店时请删掉旧的到达自动化和旧快捷指令。

### What is sent where · 隐私

- **Your phone's location never leaves the phone.** The Shortcut compares it with the store's coordinates on the device and only sends the `📍` text.
- **The personal Shortcut holds** your name, the store's name, address and coordinates, and the Butler number. It is signed on a Mac with Apple's `shortcuts sign`, so **Apple's signing service checks the file, including your name and store**. Pick a nickname if you prefer.
- **Store lookup** sends only the brand and zip code (or the address you type) to OpenStreetMap Nominatim, at most one request per second, with an identifying User-Agent.
- **The signed file** is served once from a private link (`noindex`, `no-store`) that expires after 24 hours; the file is then deleted. If the Mac cannot sign within 6 minutes, Butler sends the general Shortcut instead and says so.
- **Who receives broadcasts:** family members who have texted Butler at least once (Linq cannot text anyone first). STOP removes you. Chat ids are sealed with a Worker secret; phone numbers stay pseudonymous.
- **Limits:** the same person at the same store is announced once per 15 minutes; two family members at different stores are announced separately. Broadcasts and shopper updates have their own daily cap (`ARRIVE_DAILY`, 200), separate from model calls. Small talk like "thanks" or "👍" in the reply window is ignored.
- The web demo's **Simulate arriving** button plays out the same flow for a sample family without texting anyone.

### For developers

Older paths still work but are not offered to users: `arrival token <name>` returns a signed key for `POST /api/arrive` (`Authorization: Bearer`, JSON `{"store": "…"}`), `/a/<code>` arrival links, and the general `Butler-Notify-*.shortcut`. `revoke arrive key` cancels links and keys; getting a personal Shortcut retires older keys. The Mac signer is `worker/scripts/signer.mjs`, run by launchd every 15 seconds.

## What's in this repository

This is a source snapshot of the Cloudflare Worker that serves butler.vvtao.app, published for the event judges.

- `src/event.ts`: entry point for butler.vvtao.app.
- `src/sandbox.ts`: Linq webhook for the event line, shared checklist and live activity.
- `src/sandbox-page.ts`: companion page and the web demo (`POST /api/brain`).
- `src/arrive-broadcast.ts`, `src/arrive-setup.ts`, `src/store-lookup.ts`, `src/preview-guard.ts`, `src/event-guard.ts`: arrival broadcast, the set-up conversation and store lookup, signing jobs and limits.
- `scripts/personal-shortcut.mjs`, `scripts/sign-shortcut.mjs`, `scripts/signer.mjs`: the personal Shortcut and the Mac signer.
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
