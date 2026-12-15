import copy from "./event-copy.json";
import type { Lang } from "./locale";
import { contactPath } from "./event-files";
// Public, fictional scenes. The event line supports an explicit shopping-list
// text only. Location is optional and initiated by the visitor.
export const shortcutStyle = `
#shortcuts {scroll-margin-top:16px;padding:18px 20px 0;overflow:hidden}
#shortcuts h2,.sc-switch button,.sc-heading{display:flex;align-items:center;gap:9px}
.sc-heading{justify-content:space-between;flex-wrap:wrap}
.sc-heading small{font-size:13px}
.sc-switch:not([hidden]){display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:16px;background:#f1f2f5;margin-top:14px}
.sc-switch button{justify-content:center;font-size:15px;line-height:1.3;font-weight:600;color:#525967;padding:6px 4px;border:0;border-radius:12px;background:none}
.sc-switch button[aria-pressed=true]{background:white;box-shadow:0 1px 4px #24334326;color:#145fa8}
.sc-switch button:hover{color:#145fa8}
.sc-switch svg{width:19px;height:19px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.sc-scene:not([hidden]){display:flex;align-items:center;gap:5%;padding:14px 0;min-height:160px}
.sc-scene>svg{width:32%;max-width:168px;flex:none}
.sc-scene h3{margin:0;line-height:1.35;font-size:19px;text-wrap:balance}
.sc-scene p{font-size:15px;color:#55514b;margin:6px 0;line-height:1.48}
.sc-scene strong{display:block;font-size:15px;color:#166552;font-weight:600}
#shortcuts details{border-top:1px solid #e9e5dd;font-size:15px}
#shortcuts summary{cursor:pointer;display:flex;align-items:center;gap:12px;justify-content:space-between;padding:13px 2px;color:#145fa8;font-weight:600}
#shortcuts summary::-webkit-details-marker{display:none}
#shortcuts summary:after{content:"";width:8px;height:8px;transform:rotate(45deg);border:solid currentColor;border-width:0 2px 2px 0;margin:0 4px 4px 0;flex:none}
#shortcuts details[open] summary:after{transform:rotate(225deg);margin-bottom:-3px}
#shortcuts summary:focus-visible{outline:3px solid #84b5e5;outline-offset:-3px}
#shortcuts ol{padding-left:22px;margin:0}
#shortcuts li{margin-bottom:10px}
#shortcuts li::marker{color:#145fa8;font-weight:700}
#shortcuts a{display:inline-block;padding:10px 0 14px;text-underline-offset:3px}

.language{position:relative;font-size:15px;letter-spacing:normal}
.language summary{display:inline-flex;align-items:center;gap:8px;cursor:pointer;color:#235581;background:white;border-radius:24px;border:1px solid #ddd9d1;padding:9px 15px;min-height:44px;list-style:none}
.language summary::-webkit-details-marker{display:none}
.language summary:after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.8px 1.8px 0;transform:rotate(45deg);margin:-3px 2px 0;pointer-events:none}
.language[open] summary:after{transform:rotate(225deg);margin-top:3px}
.language>div{position:absolute;z-index:2;inset-inline-end:0;top:calc(100% + 7px);width:min(295px,100vw - 40px);display:grid;grid-template-columns:1fr 1fr;background:white;box-shadow:0 8px 28px #312a1a21;border:1px solid #e9e5dd;padding:6px;border-radius:19px}
.language a{border:none;border-radius:12px;text-align:center;padding:11px 4px}
.language a:hover,.language [aria-current]{background:#eaf3ff;color:#1057ae}
.language summary:focus-visible{outline:3px solid #84b5e5}
#sc-store{margin:16px 0 12px;padding:12px;border-radius:20px;background:#f4f7f5}
#sc-store .find{display:flex;align-items:center;gap:8px}
#sc-store input{width:100%;min-width:0;background:white;font-size:16px;padding:12px;border-radius:14px;border:1px solid #d7e4dd}
#sc-store button{color:#195b49;font-size:14px;font-weight:600;padding:8px 13px;min-height:40px;border:1px solid #d7e4dd}
#sc-store button[aria-pressed=true],#sc-store #locate{background:#146244;color:white}
#brands{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}
#sc-store small{font-size:12px}
#sc-store a{padding:8px 0 2px;font-weight:600;font-size:15px}
#sc-store iframe{width:100%;height:200px;border:0;border-radius:15px;margin-top:12px}
#at-store{display:none}
#at-store:target{display:block;scroll-margin-top:82px}
#at-store:target+header{display:none}
#at-store>a:last-child{display:block;margin-top:12px}
#shortcuts{overflow-wrap:anywhere}
:lang(zh) [data-store]{margin-inline:.16em}
#shortcuts .sc-scene>div{min-width:0}
#shortcuts ol{padding:0;padding-inline-start:22px;margin:0}
#shortcuts li{margin-bottom:16px}
#shortcuts li small{margin-top:5px}
#shortcuts .sc-contact,#shortcuts .sc-copy{display:inline-flex;align-items:center;gap:6px;padding:8px 12px;background:#edf5ff;color:#115ea7;text-decoration:none;border-radius:13px;font-weight:600;min-height:44px}
#shortcuts .sc-copy{border:0;font-size:14px;margin-top:6px}
#shortcuts .sc-copy[hidden]{display:none}
.sc-downloads{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:9px}
#shortcuts .sc-downloads a{display:flex;align-items:center;justify-content:center;gap:5px;color:white;font-weight:600;text-align:center;font-size:14px;background:#0866c6;border-radius:14px;padding:10px 6px;min-height:46px;text-decoration:none}
.sc-downloads svg,.sc-contact svg{flex:none}
#shortcuts .sc-query{font-size:14px;padding:10px 0 0}
[dir=rtl] h1,[dir=rtl] nav{letter-spacing:normal}
.row{flex-wrap:wrap}form.row{flex-wrap:nowrap}form input{min-width:0;font-size:16px}
@media(max-width:480px){
  .sc-heading{gap:5px}
  #shortcuts .sc-downloads a{font-size:13px}
}
@media(max-width:360px){.sc-downloads{grid-template-columns:1fr}}

@media(max-width:480px){
  #shortcuts{padding:15px 14px 0}
  #shortcuts h2{font-size:18px;gap:6px}
  .sc-switch button{gap:5px;font-size:14px}
  .sc-scene:not([hidden]){min-height:167px;gap:4%}
  .sc-scene h3{font-size:17px}
  .sc-scene p,.sc-scene strong{font-size:14px}
}
`;

const market = `<svg viewBox="0 0 176 136" aria-hidden="true" fill="none" stroke-linejoin="round">
<path fill="#e8f2fb" d="M22 108C-15 52 43 1 82 15c33 12 61-1 80 37 15 31-7 62-43 67Z"/>
<ellipse fill="#cadae6" cx="88" cy="119" rx="80" ry="6"/>
<path fill="#fff4d8" stroke="#65483b" stroke-width="2.5" d="M26 50h112v68H26z"/>
<path fill="#abdeeb" stroke="#65483b" stroke-width="2.5" d="M36 68h55v35H36zm66 0h26v50h-26z"/>
<path stroke="#fff" stroke-width="4" stroke-linecap="round" d="m44 85 10-10m-3 16 15-15m45 4 5-5"/>
<path fill="#d79656" stroke="#65483b" stroke-width="2.5" d="M32 98h63v7H32z"/>
<path stroke="#65483b" stroke-width="3" stroke-linecap="round" d="M109 91v6"/>
<path fill="#fff5df" d="M18 50 29 26h106l11 24v4q-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0Z"/>
<path fill="#ee7454" d="M18 50 29 26h13l-8 24v4q-8 14-16 0Zm32 0 5-24h14l-3 24v4q-8 14-16 0Zm32 0V26h13l3 24v4q-8 14-16 0Zm32 0-5-24h13l8 24v4q-8 14-16 0Z"/>
<path stroke="#65483b" stroke-width="2.5" d="M18 50 29 26h106l11 24v4q-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0-8 14-16 0ZM18 50h128"/>
<path fill="#61ad83" stroke="#266450" stroke-width="2" d="M145 103q-27-27-5-21 10-24 13 2 21-8 1 19Z"/>
<path fill="#edad67" stroke="#65483b" stroke-width="2.5" d="m137 100 4 18h16l4-18Z"/>
<path fill="#2374d5" stroke="#fff" stroke-width="3" d="M135 53c-4-5-20-19-20-30a20 20 0 1 1 40 0c0 11-16 25-20 30Z"/>
<circle cx="135" cy="23" r="7" fill="white"/>
</svg>`;

const receipt = `<svg viewBox="0 0 176 136" aria-hidden="true" fill="none" stroke-linejoin="round" stroke-linecap="round">
<path fill="#fcead6" d="M14 93C-2 60 37 5 95 16c47 9 75 22 69 66-8 49-124 59-150 11Z"/>
<ellipse fill="#e6d5ba" cx="87" cy="120" rx="76" ry="6"/>
<g stroke="#65483b" stroke-width="2.5">
<path fill="#ffcf77" d="M37 80 14 30C7 12 28 8 37 25l31 53Z"/>
<path stroke="#d48b42" stroke-width="4" d="m21 35 13-6m-6 20 13-6m-6 20 13-6"/>
<path fill="#5ba779" d="M72 68c-39-25-19-44-7-31-7-28 21-33 21-4 23-16 27 9-4 34Z"/>
<path d="m76 60 2-22" stroke="#285b49"/>
<path fill="#e0714c" d="M56 72c-20-32 9-35 15-24 10-10 26 2 11 26Z"/>
<path fill="#f0b35d" d="m23 61 9 5 9-5 9 5 9-5 9 5 9-5 9 5 9-5-8 57H30Z"/>
<path d="M43 76c0 26 29 26 29 0" stroke="#966237" stroke-width="4"/>
<g transform="rotate(12 124 63)">
<path fill="#fffefa" d="m95 14 7 5 7-5 7 5 7-5 7 5 7-5 7 5 7-5v96H95Z"/>
<path d="M112 32h22m-29 12h18m12 0h7m-37 10h15m15 0h7m-37 10h20m10 0h7" stroke="#907c70" stroke-width="3"/>
</g>
<path fill="#508dd5" stroke="#254d7d" d="M91 78h9l5-8h22l5 8h10q6 0 6 6v29q0 6-6 6H91q-6 0-6-6V84q0-6 6-6Z"/>
<circle fill="white" stroke="#254d7d" cx="116" cy="98" r="14"/><circle fill="#274b76" stroke="none" cx="116" cy="98" r="9"/>
<circle fill="white" stroke="none" cx="113" cy="95" r="3"/><path stroke="white" d="M135 86h5"/>
<path stroke="#e7a13f" stroke-width="3.5" d="M154 64l8-7m-4 15 10-1m-21-14 2-9"/>
</g></svg>`;

// A store is a local prompt for selecting a map pin, never an input to the
// public signed files. The SMS sandbox always returns the whole shared list.
const stores = [
  "Trader Joe’s",
  "Costco",
  "Whole Foods Market",
  "Safeway",
  "Target",
  "H Mart",
  "99 Ranch Market",
  "ALDI",
  "Walmart",
  "Kroger",
  "Sprouts",
  "Lidl",
  "Wegmans",
  "Publix",
  "T&T Supermarket",
  "Mitsuwa",
];
const arrow =
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>';
export function shortcutGuide(
  locale: Lang,
  query: string,
  connectedLine?: string,
) {
  const [near, open, hint] = {
    zh: [
      "附近",
      "在 Apple 地图查找分店",
      "点附近后，OpenStreetMap 将收到约 1 公里精度的位置。打开 Apple 地图时会传递搜索条件。",
    ],
    en: [
      "Nearby",
      "Find branches in Apple Maps",
      "Nearby shares a rough area (~1 km) with OpenStreetMap. Opening Apple Maps shares your search.",
    ],
    es: [
      "Cerca",
      "Buscar en Apple Maps",
      "Cerca comparte la zona (~1 km) con OpenStreetMap. Apple Maps recibe tu búsqueda al abrir.",
    ],
    ja: [
      "周辺",
      "Apple マップで店舗を検索",
      "周辺は概略位置を OpenStreetMap に送信。Apple マップを開くと検索語を送信。",
    ],
    ko: [
      "주변",
      "Apple 지도에서 찾기",
      "주변 검색은 대략적인 위치를 OpenStreetMap에, 지도 열기는 검색어를 Apple에 보냅니다.",
    ],
    ar: [
      "بالقرب",
      "بحث في خرائط Apple",
      "تتم مشاركة المنطقة التقريبية مع OpenStreetMap والبحث عند فتح خرائط Apple.",
    ],
    fr: [
      "Autour",
      "Chercher dans Plans",
      "Autour partage la zone avec OpenStreetMap. Plans reçoit la recherche à l’ouverture.",
    ],
    de: [
      "Nähe",
      "In Apple Karten suchen",
      "Nähe teilt die Umgebung mit OpenStreetMap. Karten erhält beim Öffnen die Suche.",
    ],
  }[locale];
  const s = copy[locale];
  const location = (sentence: string) =>
    sentence.replace("@", `<bdi data-store>${s.generic}</bdi>`);
  const setup = connectedLine
    ? `<ol>
  <li><a class="sc-contact" href="${contactPath}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 20a7 7 0 0 1 14 0m3-13v6m-3-3h6"/></svg>${s.contact}</a>
  <small><bdi dir="ltr">${connectedLine}</bdi> · ${s.contactHint}</small></li>
  <li><b>${s.download}</b>
  <div class="sc-downloads">
  <a href="/Butler-Arrive-${locale}.shortcut" download>${arrow}${s.arrive}</a>
  <a href="/Butler-Leave-${locale}.shortcut" download>${arrow}${s.leave}</a>
  </div><small>${s.install}</small></li>
  <li><b>${location(s.map)}</b><br><button class="sc-copy" type="button" hidden data-copied="${s.copied}" data-manual="${s.manualCopy}" aria-live="polite">${s.copy}</button>
  <small>${s.pair}</small></li></ol>
  <small>${s.privacy}</small>
  <a class="sc-query" href="sms:${connectedLine}?&amp;body=${encodeURIComponent(query)}">${s.draft} · ${query} ↗</a><br>`
    : `<p>${s.offline}</p>`;
  return `<section id="shortcuts" aria-labelledby="sc-title">
<div class="sc-heading"><h2 id="sc-title"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="7" fill="#213059"/><path d="m4 17 10-6 10 6-10 6Z" fill="#58d7d0"/><path d="m4 11 10-6 10 6-10 6Z" fill="#ff738b"/><path d="m9 14 5-3 5 3-5 3Z" fill="#e7adf9"/></svg>${s.shortcuts}</h2>
</div>
<div id="sc-store" hidden>
<div class="find"><input type="search" id="sc-name" maxlength="60" placeholder="${s.market}" aria-label="${s.store}" autocomplete="off" dir="auto">
<button id="locate" type="button">⌖ ${near}</button></div>
<div id="brands">${stores.map((name) => `<button type="button" dir="ltr">${name}</button>`).join("")}</div>
<small id="map-status" role="status">${hint}</small>
<div id="map-frame"></div>
<a id="apple-map" target="_blank" rel="noopener noreferrer" href="https://maps.apple.com/?q=grocery">${open} ↗</a>
</div>
<div class="sc-switch" role="group" aria-labelledby="sc-title" hidden>
<button type="button" aria-pressed="true" aria-controls="sc-arrive"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>${s.arrive}</button>
<button type="button" aria-pressed="false" aria-controls="sc-leave"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h3l2-3h6l2 3h3q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2Z"/><circle cx="12" cy="13" r="4"/></svg>${s.leave}</button>
</div>
<div aria-live="polite">
<div class="sc-scene" id="sc-arrive">${market}<div><h3>${location(s.arriving)}</h3>
<p>${connectedLine ? s.arrivalText : s.offline}</p>
<strong>${s.example}</strong></div></div>
<div class="sc-scene" id="sc-leave">${receipt}<div><h3>${location(s.leaving)}</h3>
<p>${s.departureText}</p>
<strong>${s.reminder}</strong></div></div>
</div>
<details id="sc-install"><summary>${connectedLine ? s.setup : s.guide}</summary>
${setup}
<a href="https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios">${s.guide} ↗</a>
</details></section>`;
}
