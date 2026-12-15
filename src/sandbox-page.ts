import { card, checkStyle } from "./sandbox-checklist";
import languages from "./languages.json";
import page from "./page.json";
import copy from "./event-copy.json";
import type { Lang } from "./locale";
import { shortcutGuide, shortcutStyle } from "./sandbox-shortcuts";
import { parse } from "./parser";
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

// The preview uses no storage, credentials or external services. Replay a
// short browser-supplied example sequence through the existing trial.
export async function preview(req: Request) {
  const result = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (
    !req.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    return result({ ok: false }, 415);
  const bytes = await limitedBody(req, 4096);
  if (!bytes) return result({ ok: false }, 413);
  const body = new TextDecoder().decode(bytes);
  try {
    const { message, text, history = [], lang } = JSON.parse(body);
    const input = message ?? text;
    if (
      !Array.isArray(history) ||
      history.length > 12 ||
      ![...history, input].every(
        (v) => typeof v === "string" && v.trim() && v.length <= 160,
      )
    )
      return result({ ok: false }, 400);
    const locale = valid(lang)
      ? lang
      : /\p{Script=Han}/u.test(input)
        ? "zh"
        : "en";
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
    const inventory = () => {
      const all = [app.stock(), ...[...extra.values()].map((i) => i.name + " × " + i.qty)]
        .filter(Boolean)
        .join(" · ");
      return all ? t.inv_head + " " + all : t.inv_empty;
    };
    const shopping = () =>
      list.size ? t.list_head + " " + [...list].join(" · ") : t.list_empty;
    const general = (p: ReturnType<typeof parse>) => {
      const items = p.items
        .filter((i) => i.key)
        .map((i) => ({ key: i.key, name: nameOf(i.key, i.name), qty: i.qty ?? 1 }));
      if (p.intent === "inventory") return inventory();
      if (p.intent === "shopping") return shopping();
      if (!items.length || items.some((i) => !(i.qty >= 1 && i.qty <= 999))) return;
      if (p.intent === "bought") {
        for (const i of items) set(i.key, i.name, have(i.key) + i.qty);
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
      if (p.intent === "out") {
        for (const i of items) {
          set(i.key, i.name, 0);
          list.add(i.name);
        }
        return shopping();
      }
    };
    const reply = (message: string) => {
      if (/^start$/i.test(message.trim()))
        return [s.emptyEggs, t.examples.shopping].join(" → ");
      if (locale === "ar")
        message = message.replace(
          /^استخدمت ([0-9]+) بيضة$/,
          "استخدمت $1 بيضات",
        );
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
      return general(p) ?? answer;
    };
    for (const previous of history) reply(previous);
    const answer = reply(input);
    return result({ simulated: true, reply: answer, understood: answer !== t.hint });
  } catch {
    return result({ ok: false }, 400);
  }
}

export function sandboxPage(req: Request, line?: string, connected = false) {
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
#turns p{border-top:1px solid #eee;padding-top:10px;margin:10px 0 0}#turns p:first-child{border:0}
.line{display:flex;align-items:center;column-gap:14px;flex-wrap:wrap;margin:10px 0}.line strong{font-size:19px;white-space:nowrap;font-variant-numeric:tabular-nums}.line .cta{margin:6px 0;font-size:16px;white-space:nowrap}
button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #84b5e5;outline-offset:2px}
${shortcutStyle}
${checkStyle}
</style>
<main id="start" data-retry="${s.retry}" data-none="${s.none}" data-unavailable="${s.unavailable}">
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
<div id="reply" role="status">${s.demoHint}</div>
<form class="row"><input aria-label="${t.hint}" maxlength="160" placeholder="${msg.buy}" required autocomplete="off"><button class="cta">${t.run}</button></form></section>
<section><h2>${s.activity}</h2><small>${s.private}</small><div id="turns"></div></section>
</main>
<script src="/sandbox.js?v=6" defer></script></html>`;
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
