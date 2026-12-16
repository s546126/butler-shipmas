import { card, checkStyle } from "./sandbox-checklist";
import languages from "./languages.json";
import page from "./page.json";
import copy from "./event-copy.json";
import type { Lang } from "./locale";
import { shortcutGuide, shortcutStyle } from "./sandbox-shortcuts";
import { parse, type Parsed } from "./parser";
import { issueToken, readToken, usableSecret } from "./preview-token";
import { cleanStore, copy as arriveCopy } from "./arrive-broadcast";
import { LIMITS, type GuardClient, type Turn } from "./preview-guard";
import { name as catalogName } from "./core";
import { kitchen, trialCopy } from "../scripts/trial.mjs";

const valid = (lang: unknown): lang is Lang =>
  typeof lang === "string" && Object.hasOwn(languages, lang);

export async function limitedBody(req: Request, limit: number) {
  if (Number(req.headers.get("content-length")) > limit) return;
  const reader = req.body?.getReader();
  const data = new Uint8Array(limit);
  let size = 0;
  if (reader)
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > limit) {
        await reader.cancel();
        return;
      }
      data.set(value, size);
      size += value.byteLength;
    }
  return data.buffer.slice(0, size);
}

// The preview stores nothing about the visitor beyond a short, random
// session. Each request needs a one-time signed token. Messages the rules
// cannot read go through the same model chain as texts, within a daily
// budget; replies never name a model or provider.
export const MAX_PREVIEW_CHARS = 200;

type Item = { key: string; name: string; qty: number | null };
type Reading = { intent: string; items: Item[] };

const reading = (p: Parsed): Reading => ({
  intent: p.intent,
  items: p.items
    .filter((i) => i.key)
    .slice(0, 8)
    .map((i) => ({ key: i.key, name: String(i.name).slice(0, 60), qty: i.qty ?? null })),
});
const isReading = (v: unknown): v is Reading =>
  !!v &&
  typeof (v as Reading).intent === "string" &&
  Array.isArray((v as Reading).items) &&
  (v as Reading).items.every((i) => i && typeof i.key === "string" && typeof i.name === "string");

export function pickLocale(lang: unknown, text = ""): Lang {
  return valid(lang) ? lang : /\p{Script=Han}/u.test(text) ? "zh" : "en";
}

// Replays a session's earlier turns, then answers the new message. A turn
// with a stored model reading uses it instead of the rules.
export function simulate(
  locale: Lang,
  turns: Turn[],
  message: string,
  override?: Reading,
) {
  const s = copy[locale];
  const t = trialCopy(locale),
    state = { eggs: 0, tomatoes: 0, used: 0 },
    list = new Set<string>();
  if (!t.singlePurchases.length) t.singlePurchases = [[s.restock], []];
  const app = kitchen(t, state, list);
  // Anything the example engine doesn't recognise goes through the SMS
  // parser, so a tester's own groceries work too. Eggs and tomatoes share
  // the example engine's counts; other items live in this map.
  const extra = new Map<string, { name: string; qty: number }>();
  const known: Record<string, keyof typeof state> = { egg: "eggs", tomato: "tomatoes" };
  // Use the catalog name, as SMS replies do, and drop request words such as
  // "need" or "要买" that the parser leaves on unknown items.
  const nameOf = (key: string, name: string) =>
    ({ egg: t.names[0], tomato: t.names[1], milk: t.names[2] })[key] ??
    catalogName(
      key,
      locale,
      name
        .replace(/^(?:(?:i|we)\s+)?(?:also\s+)?(?:need(?:\s+to\s+(?:buy|get))?|get|buy|grab|pick\s+up|want)\s+/i, "")
        .replace(/^(?:还)?(?:要|得|需要)?买/, ""),
    );
  const have = (key: string) =>
    known[key] ? state[known[key]] : (extra.get(key)?.qty ?? 0);
  const set = (key: string, name: string, qty: number) => {
    if (known[key]) state[known[key]] = qty;
    else if (qty > 0) extra.set(key, { name, qty });
    else extra.delete(key);
  };
  const fill = (key: "bought" | "bought_crossed" | "used" | "used_out_tail", items: string) =>
    t[key].replace("{items}", items);
  const home = () =>
    [app.stock(), ...[...extra.values()].map((i) => i.name + " × " + i.qty)]
      .filter(Boolean)
      .join(" · ");
  const inventory = () => (home() ? t.inv_head + " " + home() : t.inv_empty);
  const shopping = () =>
    list.size ? t.list_head + " " + [...list].join(" · ") : t.list_empty;
  const general = (p: Reading) => {
    const items = p.items.map((i) => ({ key: i.key, name: nameOf(i.key, i.name), qty: i.qty ?? 1 }));
    if (p.intent === "inventory") return inventory();
    if (p.intent === "shopping") return shopping();
    if (!items.length || items.some((i) => !(i.qty >= 1 && i.qty <= 999))) return;
    if (p.intent === "bought" || p.intent === "have") {
      for (const i of items) set(i.key, i.name, p.intent === "have" ? i.qty : have(i.key) + i.qty);
      const crossed = items.map((i) => i.name).filter((n) => list.delete(n));
      return (
        fill("bought", items.map((i) => i.name + " +" + i.qty).join(" · ")) +
        (crossed.length ? "\n" + fill("bought_crossed", crossed.join(" · ")) : "")
      );
    }
    if (p.intent === "used") {
      if (items.some((i) => i.qty > have(i.key))) return inventory();
      const empty: string[] = [];
      for (const i of items) {
        set(i.key, i.name, have(i.key) - i.qty);
        if (!have(i.key)) empty.push(i.name);
      }
      empty.forEach((n) => list.add(n));
      return (
        fill("used", items.map((i) => i.name + " −" + i.qty).join(" · ")) +
        (empty.length ? fill("used_out_tail", empty.join(" · ")) : "")
      );
    }
    if (p.intent === "need") {
      for (const i of items) list.add(i.name);
      return shopping();
    }
    if (p.intent === "unneed") {
      for (const i of items) list.delete(i.name);
      return shopping();
    }
    if (p.intent === "out") {
      for (const i of items) {
        set(i.key, i.name, 0);
        list.add(i.name);
      }
      return shopping();
    }
  };
  const reply = (message: string, model?: Reading) => {
    if (/^start$/i.test(message.trim()))
      return [s.emptyEggs, t.examples.shopping].join(" → ");
    if (locale === "ar")
      message = message.replace(/^استخدمت ([0-9]+) بيضة$/, "استخدمت $1 بيضات");
    const p = parse(message);
    if (
      message.trim() === s.emptyEggs ||
      (p.intent === "out" && p.items.length === 1 && p.items[0].key === "egg")
    ) {
      state.eggs = 0;
      list.add(t.names[0]);
      return app.reply(t.examples.shopping);
    }
    const answer = app.reply(message);
    if (answer !== t.hint)
      return p.intent === "inventory" && extra.size ? inventory() : answer;
    return general(model ?? reading(p)) ?? answer;
  };
  for (const turn of turns) reply(turn.m, isReading(turn.p) ? turn.p : undefined);
  // Example sentences belong to the example engine; anything else typed by
  // a visitor is worth a model's reading.
  const example =
    /^start$/i.test(message.trim()) ||
    message.trim() === s.emptyEggs ||
    kitchen(t, { eggs: 0, tomatoes: 0, used: 0 }, new Set()).reply(message) !== t.hint;
  const answer = reply(message, override);
  return {
    example,
    reply: answer,
    understood: answer !== t.hint,
    home: home() ? t.inv_head + " " + home() : t.inv_empty,
    list: shopping(),
    items: [...list],
  };
}

export interface PreviewDeps {
  secret?: string;
  guard?: GuardClient;
  ip: string;
  // Reads a message with the model chain, or returns nothing when no model
  // is configured, the daily budget is spent or every tier failed.
  understand?: (text: string) => Promise<Parsed | undefined>;
  now?: () => number;
}

export async function preview(req: Request, deps: PreviewDeps) {
  const result = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const fail = (status: number, error: string) => result({ ok: false, error }, status);
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return fail(415, "content_type");
  const bytes = await limitedBody(req, 2048);
  if (!bytes) return fail(413, "too_large");
  let body: { message?: unknown; token?: unknown; lang?: unknown; reset?: unknown; arrive?: unknown; store?: unknown };
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return fail(400, "bad_json");
  }
  const { secret, guard } = deps;
  if (!usableSecret(secret) || !guard) return fail(503, "unavailable");
  const now = deps.now?.() ?? Date.now();
  const claims = await readToken(secret, body?.token, now);
  if (!claims) return fail(401, "token");
  const reset = body.reset === true;
  const arrive = body.arrive === true;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!reset && !arrive) {
    if (!message) return fail(400, "empty");
    if ([...message].length > MAX_PREVIEW_CHARS) return fail(413, "too_long");
  }
  const admitted = await guard.call({
    op: "admit",
    nonce: claims.nonce,
    exp: claims.exp,
    sid: claims.sid,
    ip: deps.ip,
    now,
  });
  if (!admitted.ok)
    return fail(admitted.reason === "replay" ? 409 : admitted.reason === "rate" ? 429 : 503, admitted.reason);
  const locale = pickLocale(body.lang, message);
  if (arrive) {
    // A two-person family plays out the whole arrival: the broadcast, a
    // reply, and the shopper's updated list showing who added what.
    const zh = locale === "zh";
    const shopper = zh ? "妈妈" : "Mom",
      partner = zh ? "爸爸" : "Dad";
    const store = cleanStore(body.store) ?? "Costco";
    const turns = (admitted.turns ?? []).slice(-LIMITS.maxTurns + 1);
    const before = simulate(locale, turns, "?");
    const replyText = zh ? "要买牛奶和面包" : "Out of milk and need bread";
    const after = simulate(locale, turns, replyText);
    const added = after.items.filter((i) => !before.items.includes(i));
    const labelled = after.items.map((i) => (added.includes(i) ? arriveCopy.by(locale, i, partner) : i));
    if (after.understood)
      await guard.call({ op: "save", sid: claims.sid, turns: [...turns, { m: replyText }], now });
    return result({
      ok: true,
      simulated: true,
      arrive: {
        store,
        steps: [
          { who: shopper, text: zh ? `📍 到 ${store} 了（快捷指令自动发送）` : `📍 Arrived at ${store} (sent by the Shortcut)` },
          { who: "Butler → " + partner, text: arriveCopy.broadcast(locale, shopper, store, before.list) },
          { who: partner, text: replyText },
          { who: "Butler → " + shopper, text: arriveCopy.update(locale, partner, arriveCopy.list(locale, labelled.join(" · "))) },
        ],
      },
      home: after.home,
      list: after.list,
      token: await issueToken(secret, claims.sid, now),
    });
  }
  if (reset) {
    const token = await issueToken(secret, undefined, now);
    const fresh = simulate(locale, [], "?");
    return result({ ok: true, token, home: fresh.home, list: fresh.list });
  }
  const turns = (admitted.turns ?? []).slice(-LIMITS.maxTurns);
  const token = await issueToken(secret, claims.sid, now);
  if (turns.length >= LIMITS.maxTurns) {
    // A session holds a dozen turns; ask the visitor to start over.
    const full = simulate(locale, turns, "?");
    return result({ simulated: true, reply: copy[locale].retry, understood: false, home: full.home, list: full.list, token });
  }
  let sim = simulate(locale, turns, message);
  let model: Reading | undefined;
  if (!sim.example && deps.understand) {
    try {
      const parsed = await deps.understand(message);
      if (parsed) {
        const candidate = simulate(locale, turns, message, reading(parsed));
        if (candidate.understood) {
          sim = candidate;
          model = reading(parsed);
        }
      }
    } catch {
      // Fall back to the rules quietly. No provider detail leaves the Worker.
    }
  }
  if (sim.understood)
    await guard.call({ op: "save", sid: claims.sid, turns: [...turns, model ? { m: message, p: model } : { m: message }], now });
  return result({
    simulated: true,
    reply: sim.reply,
    understood: sim.understood,
    home: sim.home,
    list: sim.list,
    token,
  });
}

// How to set up the "Arrive" broadcast, shown on the page and linked from
// the arrival-link page. Chinese and English; other languages use English.
function arriveGuide(locale: Lang, line?: string) {
  const zh = locale === "zh";
  const steps = zh
    ? [
        "用 iPhone 的 iMessage 给 Butler 发「到店设置」，或一句话「到店设置 V Costco 94043」。Butler 问清称呼、店和邮编，列出最近三家让你选（地址来自 OpenStreetMap）。",
        "几分钟内收到你的专属快捷指令，点一下安装；再在「快捷指令 → 自动化 → 到达」填店的地址，选「立即运行」（iOS 17 及以上）。",
        "到店 500 米内，快捷指令从你的手机发「📍 V 到 Costco 了」。Butler 通知家里其他人；30 分钟内他们回复的东西会加进清单，并把标明谁加的最新清单发给你。",
      ]
    : [
        "Over iMessage on iPhone, text Butler \u201carrival setup\u201d, or all at once: \u201carrival setup V Costco 94043\u201d. Butler asks for your name, store and zip code and lists the three nearest stores (addresses from OpenStreetMap).",
        "Within a few minutes you get your own Shortcut; tap to add it, then in Shortcuts \u2192 Automation \u2192 Arrive set the store's address and choose Run Immediately (iOS 17 or later).",
        "Within 500 m of the store it texts \u201c\ud83d\udccd V arrived at Costco\u201d from your phone. Butler tells the rest of the family; for 30 minutes anything they reply goes on the list and you get the update showing who added what.",
      ];
  const note = zh
    ? "定位只在你的手机上用。专属快捷指令里有你的称呼和店名，会经 Apple 签名服务校验。用普通短信的家人不会收到快捷指令，可以手动发「📍 到 Costco 了」，也都能收到广播。Linq 沙盒号只能给发过消息的人发短信；回 STOP 不再接收。"
    : "Your location stays on your phone. The personal Shortcut holds your name and store, and Apple's signing service checks it. Family on plain SMS get no Shortcut; they can text \u201c\ud83d\udccd Arrived at Costco\u201d by hand, and everyone receives broadcasts. The Linq sandbox number only texts people who have texted it; reply STOP to stop.";
  return `<section id="arrive"><h2>${zh ? "到店广播" : "Arrival broadcast"}</h2><ol>${steps.map((x) => `<li>${x}</li>`).join("")}</ol><small>${note}</small>${line ? "" : `<small>${zh ? "短信暂未接通，可先用上面的「模拟到店」。" : "Texting isn't connected yet; try Simulate arriving above."}</small>`}</section>`;
}

export function sandboxPage(
  req: Request,
  line?: string,
  connected = false,
  token?: string,
) {
  const requested = new URL(req.url).searchParams.get("lang");
  const preferred = req.headers
    .get("accept-language")
    ?.split(",")
    .map((l) => l.trim().split(/[;-]/)[0].toLowerCase())
    .find(valid);
  const locale = valid(requested) ? requested : (preferred ?? "en");
  const s = copy[locale],
    t = trialCopy(locale),
    msg = t.examples;
  const number = line?.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "+1 ($1) $2-$3");
  const html = `<!doctype html><html lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><meta charset="utf-8">
<meta name="format-detection" content="telephone=no">\n<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon192.png"><meta name="theme-color" content="#146244"><title>Butler · ${s.title}</title>
<style>
*{box-sizing:border-box}body{background:#faf8f4;color:#25221e;font:16px/1.55 system-ui,sans-serif;margin:0}
main{max-width:630px;margin:auto;padding:20px 18px 60px}nav,.row{display:flex;justify-content:space-between;align-items:center;gap:8px}
nav{font-weight:700;color:#765219;letter-spacing:.05em}a{color:#165da5}nav a,button,input{font:inherit;text-decoration:none;border-radius:22px;min-height:42px;background:white;padding:8px 14px;border:1px solid #d9d6cd;color:#254f77}
h1{letter-spacing:-.04em;line-height:1.15;font-size:clamp(32px,6vw,48px);margin:32px 0 14px}
h2{font-size:20px;margin:0}section{background:white;margin-top:22px;border:1px solid #e9e5dd;border-radius:24px;padding:20px}
p{margin:8px 0 14px}small,aside{display:block;color:#635e55;font-size:14px}button{cursor:pointer}button:hover{border-color:#2979c9}
.cta{display:inline-block;border:0;text-decoration:none;background:#0866c6;color:white;border-radius:24px;font-weight:600;padding:11px 18px;margin:0 0 10px}
#examples{display:flex;gap:6px;flex-wrap:wrap;margin:16px 0}#examples button{font-size:14px}
input{width:0;flex:1;border-radius:14px;color:inherit}form button.cta{margin:0}
#reply{white-space:pre-line;background:#f2f2f4;padding:12px 16px;border-radius:16px;margin:12px 0;overflow-wrap:anywhere}
#thread{list-style:none;padding:0;margin:12px 0 0}#thread li{white-space:pre-line;overflow-wrap:anywhere;font-size:14px;color:#555;margin:6px 0}#thread b{display:block;color:#222;font-weight:600}
#state{display:grid;gap:4px;font-size:14px;background:#fff;border:1px solid #e3e3e8;border-radius:12px;padding:10px 14px;margin:0 0 12px;overflow-wrap:anywhere}
button:disabled{opacity:.45;cursor:not-allowed}
#turns p{border-top:1px solid #eee;padding-top:10px;margin:10px 0 0}#turns p:first-child{border:0}
.line{display:flex;align-items:center;column-gap:14px;flex-wrap:wrap;margin:10px 0}.line strong{font-size:19px;white-space:nowrap;font-variant-numeric:tabular-nums}.line .cta{margin:6px 0;font-size:16px;white-space:nowrap}
button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #84b5e5;outline-offset:2px}
${shortcutStyle}
${checkStyle}
</style>
<main id="start" data-retry="${s.retry}" data-none="${s.none}" data-unavailable="${s.unavailable}" data-token="${token ?? ""}">
<nav><span>Butler</span><details class="language"><summary aria-label="${page.language[locale]} · ${languages[locale]}">
<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20"/></svg>
${languages[locale]}</summary><div>${Object.entries(languages)
    .map(
      ([code, name]) =>
        `<a href="?lang=${code}" lang="${code}" dir="auto" ${code === locale ? 'aria-current="page"' : ""}>${name}</a>`,
    )
    .join("")}</div></details></nav>
<section id="at-store"><h2>${s.arrived}</h2>
${
  connected && line
    ? `<p>${s.confirm}</p><a class="cta" href="sms:${line}?&amp;body=${encodeURIComponent(msg.shopping)}">${s.draft} · ${msg.shopping}</a>
<small><bdi dir="ltr">${number}</bdi> · ${s.notice}</small>`
    : `<p>${s.offline}</p>`
}
<a href="#start">${s.home}</a></section>
<header>
<h1>${s.hero}</h1><p>${s.lead}</p>
${
  line
    ? `<div class="line"><strong dir="ltr">${number}</strong><a class="cta" href="sms:${line}?&amp;body=START">${s.start}</a></div>
<small>${connected ? s.notice : s.waiting}</small>`
    : `<aside>${s.offline}</aside>`
}
</header>
${card(locale, connected ? line : undefined)}
${shortcutGuide(locale, msg.shopping, connected ? line : undefined)}
<section><div class="row"><h2>${s.demo}</h2><button id="reset">${t.reset}</button></div>
<small>${s.simulation}</small>
<div id="examples">${[msg.buy, locale === "ar" ? "استخدمت 12 بيضة" : msg.use.replace("4", "12"), msg.shopping, s.restock, msg.inventory].map((x) => `<button>${x}</button>`).join("")}</div>
<button id="arrive-demo" class="cta" type="button">${locale === "zh" ? "模拟到店 · Costco" : "Simulate arriving · Costco"}</button>
<ol id="thread"></ol>
<div id="reply" role="status">${s.demoHint}</div>
<p id="state" aria-live="polite"><span id="home">${t.inv_empty}</span><span id="list">${t.list_empty}</span></p>
<form class="row"><input aria-label="${t.hint}" maxlength="${MAX_PREVIEW_CHARS}" placeholder="${msg.buy}" required autocomplete="off"><button class="cta" disabled>${t.run}</button></form></section>
<section><h2>${s.activity}</h2><small>${s.private}</small><div id="turns"></div></section>
${arriveGuide(locale, connected ? line : undefined)}
</main>
<script src="/sandbox.js?v=8" defer></script></html>`;
  return new Response(req.method === "HEAD" ? null : html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; manifest-src 'self'; frame-src https://www.openstreetmap.org; base-uri 'none'; frame-ancestors https://app.merryshipmas.com https://merryshipmas.com; form-action 'none'",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
