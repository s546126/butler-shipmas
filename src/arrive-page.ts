// The member's arrival setup page at /a/<code>. The link itself is the
// credential, so the page knows who it is for and asks for nothing. It never
// shows a signed key, and search engines are told not to index it.

export const privateHeaders = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export type PageLang = "zh" | "en";

export function pageLang(req: Request): PageLang {
  const asked = new URL(req.url).searchParams.get("lang");
  if (asked === "zh" || asked === "en") return asked;
  const first = req.headers
    .get("accept-language")
    ?.split(",")
    .map((l) => l.trim().split(/[;-]/)[0].toLowerCase())
    .find((l) => l === "zh" || l === "en");
  return first === "zh" ? "zh" : "en";
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface ArrivalInfo {
  name?: string;
  others: number;
  reachable: string[];
  link: string;
}

const text = {
  zh: {
    title: "到店通知",
    bad: "这个到店链接无效或已作废。给 Butler 发「到店设置」重新设置。",
    you: (name: string) => `你是 <b>${name}</b>。`,
    unnamed: "家人",
    family: (others: number, reachable: string[]) =>
      others === 0
        ? "家里还没有其他人。给 Butler 发「邀请码」邀请家人。"
        : reachable.length
          ? `家里另外 ${others} 人，到店时会通知：<b>${reachable.join("、")}</b>。` +
            (others > reachable.length ? `另有 ${others - reachable.length} 人还没给 Butler 发过消息，先让他们发一条。` : "")
          : `家里另外 ${others} 人，但都还没给 Butler 发过消息。先让他们发任意一条，才能收到通知。`,
    step1: "复制你的到店网址：",
    copy: "复制",
    copied: "已复制",
    step2a: "添加快捷指令",
    step2b: "，导入时粘贴刚复制的网址。",
    step2manual:
      "不想导入也行：新建快捷指令，加一个「获取 URL 内容」，粘贴网址，点「显示更多」把方法改成 POST。",
    step3:
      "打开 快捷指令 → 自动化 → 新建 → 到达，选你常去的店，选「立即运行」，然后运行快捷指令「Butler 到店通知」。",
    store: "想在通知里写店名，就在网址末尾加 ?store=Costco；不加就写「到超市了」。",
    test: "测试到店",
    testNote: "测试不会发短信，只显示会通知谁。",
    rules:
      "沙盒号码只能给先发过消息的人发短信：家人要先给 Butler 发一次 START（Linq 2008）。同一家庭 15 分钟只通知一次，回 STOP 可退订。这个链接就是你的凭证，别转发给别人；发「撤销到店口令」立即作废。",
    failed: "没有成功，请稍后再试。",
  },
  en: {
    title: "Arrival alerts",
    bad: 'This arrival link is invalid or revoked. Text Butler "arrival setup" to set up again.',
    you: (name: string) => `You are <b>${name}</b>.`,
    unnamed: "a family member",
    family: (others: number, reachable: string[]) =>
      others === 0
        ? "No one else is in your household yet. Text Butler INVITE to add your family."
        : reachable.length
          ? `${others} other family member(s). On arrival Butler will text: <b>${reachable.join(", ")}</b>.` +
            (others > reachable.length ? ` ${others - reachable.length} haven't texted Butler yet; ask them to send one message.` : "")
          : `${others} other family member(s), but none has texted Butler yet. Each needs to send one message first.`,
    step1: "Copy your arrival URL:",
    copy: "Copy",
    copied: "Copied",
    step2a: "Add the Shortcut",
    step2b: " and paste the URL when it asks.",
    step2manual:
      "Or build it yourself: a new shortcut with one Get Contents of URL action, paste the URL, tap Show More and set the method to POST.",
    step3:
      "Open Shortcuts → Automation → New → Arrive, pick your usual store, choose Run Immediately and run the “Butler Arrival” shortcut.",
    store: "To name the store in the text, add ?store=Costco to the end of the URL. Otherwise it says “the store”.",
    test: "Test arrival",
    testNote: "The test texts no one; it shows who would be told.",
    rules:
      "The sandbox number can only text people who have messaged it first: each family member must text Butler START once (Linq 2008). One alert per household per 15 minutes; reply STOP to opt out. This link is your credential, so don't share it. Text “revoke arrive key” to cancel it at once.",
    failed: "That didn't work. Try again later.",
  },
};

export function arrivalPage(lang: PageLang, info: ArrivalInfo | undefined, status = 200, head = false) {
  const t = text[lang];
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const body = info
    ? `<p>${t.you(esc(info.name || t.unnamed))} ${t.family(info.others, info.reachable.map(esc))}</p>
<ol>
<li>${t.step1}<div class="row"><code id="url">${esc(info.link)}/arrive</code><button id="copy" type="button">${t.copy}</button></div></li>
<li><a class="cta" href="/Butler-Arrival-${lang}.shortcut">${t.step2a}</a>${t.step2b}<small>${t.step2manual}</small></li>
<li>${t.step3}</li>
</ol>
<p><button id="test" class="cta" type="button" data-url="${esc(info.link)}/test">${t.test}</button> <small>${t.testNote}</small></p>
<p id="out" role="status"></p>
<small>${t.store}</small>
<small>${t.rules}</small>`
    : `<p>${t.bad}</p>`;
  const html = `<!doctype html><html lang="${lang === "zh" ? "zh-CN" : "en"}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive">
<meta name="referrer" content="no-referrer"><title>Butler · ${t.title}</title>
<style nonce="${nonce}">body{font:17px/1.5 -apple-system,system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:1.2rem;color:#1d1d1f}
h1{font-size:1.5rem}li{margin:.9rem 0}small{display:block;color:#555;margin:.5rem 0}.row{display:flex;gap:.5rem;align-items:center;margin-top:.4rem}
code{flex:1;word-break:break-all;background:#f2f2f5;padding:.5rem;border-radius:8px;font-size:.85rem}
button,.cta{font:inherit;padding:.5rem .9rem;border-radius:10px;border:0;background:#0a7c4a;color:#fff;text-decoration:none;display:inline-block}
#copy{background:#333}#out{font-weight:600}</style>
<h1>Butler · ${t.title}</h1>
${body}
${
  info
    ? `<script nonce="${nonce}">
const $=(i)=>document.getElementById(i);
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText($("url").textContent);$("copy").textContent=${JSON.stringify(t.copied)}}catch{getSelection().selectAllChildren($("url"))}};
$("test").onclick=async()=>{const b=$("test");b.disabled=true;try{const r=await fetch(b.dataset.url,{method:"POST"});const j=await r.json();$("out").textContent=j.message||${JSON.stringify(t.failed)}}catch{$("out").textContent=${JSON.stringify(t.failed)}}b.disabled=false};
</script>`
    : ""
}</html>`;
  return new Response(head ? null : html, {
    status,
    headers: {
      ...privateHeaders,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
