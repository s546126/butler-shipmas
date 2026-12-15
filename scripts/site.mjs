import { readFileSync, writeFileSync } from "node:fs";
import copy from "../src/page.json" with { type: "json" };
import languages from "../src/languages.json" with { type: "json" };
import { renderTrial } from "./trial.mjs";
import trial from "./trial.json" with { type: "json" };
const css = readFileSync(new URL("site.css", import.meta.url), "utf8");
const cards = [
  ["🥚", "pantry", "buy", "use", "inventory", "out", "lasts"],
  ["🛒", "groceries", "need", "shopping", "order"],
  ["🍳", "meal", "recipe", "swap", "menu_week", "plan_shop"],
  ["🥡", "delivery", "takeout"],
  [
    "⏰",
    "chores",
    "remind",
    "remind_list",
    "remind_done",
    "remind_cancel",
    "briefing_off",
    "briefing_on",
  ],
  ["👪", "family", "invite", "join", "help"],
];
const locale = {
  en: "en_US",
  zh: "zh_CN",
  es: "es_ES",
  ja: "ja_JP",
  ko: "ko_KR",
  ar: "ar_SA",
  fr: "fr_FR",
  de: "de_DE",
};
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
for (const l of Object.keys(languages)) {
  const t = (k) => escape(copy[k][l]);
  const options = Object.entries(languages)
    .map(
      ([key, v]) =>
        `<option lang="${key}" dir="auto" value="${key}"${key === l ? " selected" : ""}>${v}</option>`,
    )
    .join("");
  const bubbles = [
    "buy",
    "bought",
    "use",
    "used",
    "remind",
    "set",
    "brief",
    "order",
    "ordered",
  ]
    .map(
      (k) =>
        `<div class="b ${k === "brief" ? "push" : ["buy", "use", "remind", "order"].includes(k) ? "me" : "bot"}">${t(k)}</div>`,
    )
    .join("\n");
  const html = `<!doctype html>
<html lang="${l}"${l === "ar" ? ' dir="rtl"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t("title")}</title>
<meta name="description" content="${t("lead")}">
<meta property="og:title" content="${t("title")}">
<meta property="og:description" content="${t("lead")}">
<meta property="og:locale" content="${locale[l]}">
<meta property="og:url" content="https://butler.vvtao.app/?lang=${l}">
<link rel="canonical" href="https://butler.vvtao.app/">
<script>
const supported=${JSON.stringify(Object.keys(languages))};
const url=new URL(location.href);
let saved;
try { saved=localStorage.getItem('butler-language') } catch {}
const browser=(navigator.languages?.[0] || navigator.language || '').toLowerCase().split('-')[0];
const preferred=supported.includes(saved)?saved:supported.includes(browser)?browser:'en';
if(!supported.includes(url.searchParams.get('lang')) && preferred!==document.documentElement.lang){
 url.searchParams.set('lang',preferred);
 location.replace(url);
}
function chooseLanguage(l){
 try { localStorage.setItem('butler-language',l) } catch {}
 url.searchParams.set('lang',l);
 location.assign(url);
}
</script>
<style>${css}</style>
</head><body><main>
<nav><span class="badge">${l === "zh" ? "家庭管家" : "Butler"}</span>
<span class="language-picker">
<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/></svg>
<select aria-label="${t("language")}" onchange="chooseLanguage(this.value)">${options}</select>
<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>
</span></nav>
<div class="hero"><div><h1>${t("heading")}</h1><p class="lead">${t("lead")}</p>
<button id="trial-open" aria-haspopup="dialog" hidden>${escape(trial.try[l])}</button>
<a dir="ltr" class="number" href="sms:+12054909563">+1 (205) 490-9563</a>
<div class="note">${t("note")}</div></div>
<div class="phone" role="group" aria-label="${t("chat")}"><div class="bar">${t("chat")}</div><div class="chat">${bubbles}</div></div></div>
<section><h2>${t("features")}</h2><div class="grid">
${cards.map(([icon, key, ...items]) => `<div class="card"><h3>${icon} ${t(key)}</h3><p>${t(key === "groceries" ? "groceryInfo" : key + "Info")}</p><code>${t(items[0])}</code></div>`).join("\n")}
</div></section>
<section><h2>${t("examples")}</h2><table>
${cards.map(([, key, ...items]) => `<tr><th scope="row">${t(key)}</th><td>${items.map((i) => "<bdi>" + t(i) + "</bdi>").join(" · ")}</td></tr>`).join("\n")}
</table></section>
<footer>${t("privacy")}</footer>
</main>
${renderTrial(l, escape)}
</body></html>`;
  writeFileSync(new URL("../public/" + l + ".html", import.meta.url), html);
}

// Ship only the shared client-side tracker, without demo fixtures or kitchen code.
const { build, transform } = await import("esbuild");
const { fileURLToPath } = await import("node:url");
const radar = (path) =>
  new URL("../../demo/src/radar/" + path, import.meta.url);
const js = (
  await build({
    entryPoints: [fileURLToPath(radar("account.ts"))],
    bundle: true,
    write: false,
    minify: true,
    format: "iife",
    target: "es2022",
  })
).outputFiles[0].text;
const radarCss = (
  await transform(
    readFileSync(radar("style.css"), "utf8") +
      "\n" +
      readFileSync(radar("../family.css"), "utf8"),
    {
      loader: "css",
      minify: true,
    },
  )
).code;
if (/<\/script/i.test(js) || /<\/style/i.test(radarCss))
  throw new Error("Unsafe inline ReturnRadar asset");
writeFileSync(
  new URL("../public/return-radar.json", import.meta.url),
  JSON.stringify({ css: radarCss, js }),
);
