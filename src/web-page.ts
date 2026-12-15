import { directory, formGuard } from "./family-purchases";
import { local } from "./schedule";
import { label, name, type Item, type Store } from "./core";
import { digest, newToken } from "./private-links";

const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function display(i: Item, lang: "en" | "zh") {
  const text = label(i, lang);
  if (lang !== "en" || !i.unit || i.qty == null || i.qty === 1) return text;
  if (i.unit === "loaf") return text.replace(/loaf$/, "loaves");
  if (i.unit === "box" || i.unit === "bunch") return text + "es";
  return /^(bottle|bag|pack|can|tub|case|roll|tray|head|stick|gallon)$/.test(
    i.unit,
  )
    ? text + "s"
    : text;
}
const style = `
*{box-sizing:border-box}
body{margin:0 auto;padding:20px 14px 48px;max-width:650px;background:#faf8f4;color:#1c1c1e;font:16px/1.55 -apple-system,"PingFang SC",system-ui,sans-serif;overflow-wrap:anywhere}
nav,.tabs,li{display:flex;gap:10px;align-items:center;justify-content:space-between}
nav{margin-bottom:16px}nav>a:first-child{display:flex;gap:8px;align-items:center;font-size:17px;color:#1c1c1e;margin-inline-end:auto}
nav>a:nth-child(2){border:1px solid #d4d4db;border-radius:24px;background:white;font-size:14px;padding-inline:13px}
nav button{font-size:14px;color:#63636a}
.tabs span{font-size:12px;background:#e9f2ff;color:#006ad7;display:inline-block;min-width:19px;padding:1px 5px;border-radius:20px}
li .info{display:grid;gap:3px}li bdi{font-weight:600}li .info small{max-width:none}
li a.receipt{background:#eaf3ff;padding:11px 12px;border-radius:12px;font-size:14px;flex:none}
a#family-open{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;margin-top:9px;background:#f8f7f4;border-radius:12px;padding:11px 14px}a#family-open span:first-child{color:#373943}
a.pending{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px;border-radius:16px;background:#edf5ff;margin-top:16px}
.pending span{color:#344c65;font-size:14px;display:block;margin-top:4px;font-weight:400}
li .store{padding:5px 9px;border-radius:9px;background:#f4f5f1;color:#275544}
.account-note{font-size:13px;line-height:1.65}
a,button{font:inherit;font-weight:600;text-decoration:none;color:#006ad7;padding:9px 4px;min-height:44px;border:none;background:transparent;cursor:pointer}
form{margin:0}main{background:white;border-radius:24px;padding:clamp(16px,4vw,24px);border:1px solid #ece9e2;box-shadow:0 8px 36px #3527050e}
h1{font-size:22px;margin:0}p,small{color:#63636a}p{font-size:15px}small{max-width:46%}
.tabs{background:#ebe9e5;padding:4px;border-radius:16px;margin:0 0 16px;gap:4px}
.tabs a{flex:1;text-align:center;color:#63636a;border-radius:12px}
@media(max-width:440px){.tabs a{font-size:13px;padding-inline:0;display:flex;justify-content:center;align-items:center;gap:3px;line-height:1.3}.tabs{align-items:stretch}}
.tabs [aria-current]{background:white;color:#006ad7;box-shadow:0 1px 5px #30260716}
main button,input{font:inherit;border-radius:12px;padding:10px 12px;border:1px solid #d4d4db;width:100%;margin-top:10px;min-height:46px}
main button{font-weight:600}.apple{background:#000;color:white}.link{background:#006ad7;color:white}
ul{list-style:none;margin:8px 0 0;padding:0}li{padding:14px 0;border-top:1px solid #ece9e2}
[role=alert]{color:#9d322c}
`;
export async function accountPage(
  db: Store,
  session: string,
  url: URL,
  zh: boolean,
  headers: Record<string, string>,
  google: boolean,
  apple: boolean,
) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const lang = zh ? "zh" : "en";
  const brand = t("家庭管家", "Butler");
  const nonce = newToken();
  const shopping = url.searchParams.get("view") === "shopping";
  const returns = url.searchParams.get("view") === "returns";
  const family = url.searchParams.get("view") === "purchases";
  const compact = family || returns;
  const [data, inventoryOrCount, groceries] = session
    ? await db.batch([
        db.stmt(
          `SELECT s.provider,s.subject,m.handle,m.household_id,m.handle IS NOT NULL AS linked FROM web_sessions s
      LEFT JOIN web_links l ON l.subject=s.subject
      LEFT JOIN members m ON m.handle=l.handle AND m.household_id=l.household_id AND m.opted_out=0
      WHERE s.digest=? AND s.expires_at>?`,
          session,
          db.now,
        ),
        ...(compact ? ["shopping"] : ["items", "shopping"]).map((table, i) =>
          db.stmt(
            `SELECT ${compact ? "count(*) AS total" : "a.key,a.name,a.qty,a.unit," + (i ? "a.store" : "NULL") + " AS store"}
      FROM web_sessions s JOIN web_links l ON l.subject=s.subject
      JOIN members m ON m.handle=l.handle AND m.household_id=l.household_id
      JOIN ${table} a ON a.household_id=m.household_id
      WHERE s.digest=? AND s.expires_at>? AND m.opted_out=0
      ${compact ? "" : "ORDER BY " + (i ? "a.added_at,a.rowid" : "a.updated_at DESC")}`,
            session,
            db.now,
          ),
        ),
      ])
    : [];
  const user = data?.results[0] as
    | {
        provider: string;
        linked: number;
        subject: string;
        handle: string | null;
        household_id: number | null;
      }
    | undefined;
  const path = "?lang=" + lang;
  const form = (action: string, body: string) =>
    `<form method="post" action="/auth/${action}${path}">${body}</form>`;
  let radarStyle = "",
    radarScript = "";
  let body = "",
    tabs = "",
    logout = "";
  if (!user) {
    body = `<h1>${t("登录家庭管家", "Sign in to Butler")}</h1>
      <p>${t("查看家里的库存和待买清单。首次登录需通过管家短信验证家庭身份。", "See your pantry and shopping list. Link your existing Butler membership by text on first sign-in.")}</p>`;
    if (url.searchParams.get("error") === "login")
      body +=
        '<p role="alert">' +
        t("登录未完成，请重试。", "Sign-in did not complete. Please retry.") +
        "</p>";
    if (google)
      body += form(
        "google/start",
        "<button>" +
          t("使用 Google 账号登录", "Sign in with Google") +
          "</button>",
      );
    if (apple)
      body += form(
        "apple/start",
        '<button class="apple">' +
          t("通过 Apple 登录", "Sign in with Apple") +
          "</button>",
      );
  } else {
    logout = form("logout", "<button>" + t("退出", "Sign out") + "</button>");
    if (!user.linked) {
      body = `<h1>${t("绑定我的家庭", "Link my household")}</h1>
        <p>${t("用已登记的号码私信管家「网页登录」，在下方输入本人收到的绑定码。绑定后，当前", "From your enrolled number, text Butler “web login” privately. Enter your own code below. This")} ${user.provider === "apple" ? "Apple" : "Google"} ${t("账号可查看家庭库存和采购清单。", "account will be able to view your household’s pantry and list.")}</p>`;
      if (url.searchParams.get("error") === "pair")
        body +=
          '<p role="alert">' +
          t(
            "绑定失败。请检查绑定码是否过期，或先解除原绑定。",
            "Could not link. Check the code or remove a previous link first.",
          ) +
          "</p>";
      body += form(
        "link",
        `<label>${t("10 分钟内有效的绑定码", "Link code · valid for 10 minutes")}<input name="code" required maxlength="24" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false"></label><button class="link">${t("确认绑定", "Link this account")}</button>`,
      );
    } else {
      const count = compact
        ? (inventoryOrCount.results[0] as { total: number }).total
        : groceries.results.length;
      const kitchen = t("厨房管家", "Kitchen"),
        list = t("采购清单", "Shopping list");
      tabs = `<div class="tabs"><a href="${path}" ${shopping || returns ? "" : 'aria-current="page"'}>${kitchen}</a><a href="${path}&amp;view=shopping" ${shopping ? 'aria-current="page"' : ""}>${list} <span>${count}</span></a><a href="${path}&amp;view=returns" ${returns ? 'aria-current="page"' : ""}>${t("小票售后", "Receipts")}</a></div>`;
      if (compact) {
        const scope = await digest(
          JSON.stringify([
            "return-radar:v1",
            user.subject,
            user.handle,
            user.household_id,
          ]),
        );
        const asset = await db.env.ASSETS.fetch(
          new URL("/return-radar.json", url),
        );
        if (!asset.ok) return new Response(null, { status: 503, headers });
        const widget = await asset.json<{ css: string; js: string }>();
        radarStyle = widget.css;
        radarScript = widget.js;
        const attrs = `data-guard="${await formGuard(session)}" data-day="${local(db.now).toISODate()}"`;
        if (family) {
          const offset = url.searchParams.get("page") ?? "0";
          const page = /^\d{1,6}$/.test(offset) ? Number(offset) : 0;
          const filter = url.searchParams.get("filter");
          const mode =
            filter === "soon" || filter === "late" ? filter : "newest";
          const records = await directory(
            db,
            session,
            user.household_id!,
            user.handle!,
            page,
            mode,
          );
          const result = url.searchParams.get("result");
          const message =
            result === "changed"
              ? t(
                  "记录已存在或发生变化。请在列表中核对。",
                  "This purchase already exists or changed. Check the list.",
                )
              : result === "invalid"
                ? t(
                    "未保存。请核对数量和日期，不要提交联系方式。",
                    "Not saved. Check quantity, dates and contact details.",
                  )
                : result === "saved"
                  ? t("家庭记录已更新。", "Family records updated.")
                  : "";
          const pageLink = (n: number, text: string) =>
            `<a href="${path}&amp;view=purchases&amp;filter=${mode}&amp;page=${n}">${text}</a>`;
          body = `${message ? `<p role="status">${message}</p>` : ""}<section id="family" ${attrs} data-mode="${mode}" data-records="${escape(JSON.stringify(records.rows))}"></section>
          <div class="family-heading">${page ? pageLink(page - 1, t("上一页", "Newer")) : ""}${records.more ? pageLink(page + 1, t("下一页", "Older")) : ""}</div>`;
        } else {
          body = `<section id="radar" data-scope="${scope}" ${attrs}><noscript>${t("请开启 JavaScript 以使用本机订单。", "Enable JavaScript for local orders.")}</noscript></section>`;
        }
      } else {
        const stock = inventoryOrCount.results as unknown as Item[];
        const listItems = groceries.results as unknown as (Item & {
          store: string | null;
        })[];
        const current = new Map(stock.map((row) => [row.key, row]));
        const onList = new Set(listItems.map((row) => row.key));
        const title = (i: Item) => escape(display(i, lang));
        const rows = shopping ? listItems : stock;
        body = `<h1>${shopping ? list : t("家里现有", "At home")}</h1>`;
        if (rows.length) {
          body +=
            "<ul>" +
            rows
              .map((i) => {
                const also = current.get(i.key);
                const hint = shopping
                  ? also
                    ? t("家里还有 ", "At home · ") + title(also)
                    : ""
                  : onList.has(i.key)
                    ? t("已在采购清单", "Also on your list")
                    : "";
                const info = `<div class="info"><bdi>${title(i)}</bdi>${hint ? "<small>" + hint + "</small>" : ""}</div>`;
                const action = shopping
                  ? '<small class="store">' +
                    escape(
                      (i as (typeof listItems)[number]).store ||
                        t("未指定", "Unassigned"),
                    ) +
                    "</small>"
                  : `<a class="receipt" data-item="${escape(name(i.key, lang, i.name))}" href="${path}&amp;view=returns#new-receipt">${t("记小票", "Receipt")}</a>`;
                return "<li>" + info + action + "</li>";
              })
              .join("") +
            "</ul>";
        } else body += "<p>" + t("暂时没有商品。", "No items yet.") + "</p>";
        if (!shopping) {
          const preview =
            listItems.slice(0, 3).map(title).join(" · ") +
            (listItems.length > 3 ? " …" : "");
          body += `<a class="pending" href="${path}&amp;view=shopping"><div>${t("要买", "To buy")} · ${count}<span>${preview || t("清单已买齐", "All caught up")}</span></div>›</a>`;
        }
      }
      if (!family && !shopping)
        body += `<a id="family-open" href="${path}&amp;view=purchases"><span>${t("家庭采购记录", "Family purchases")}</span><span>${t("查看保质期", "Check dates")} ›</span></a>`;
    }
  }
  // Only an opaque session marker crosses tabs. No order or account data is broadcast.
  const marker = user ? await digest("tab:" + session) : "";
  const notify = `try{
    const key="butler.receipt.selection";
    const marker="${marker}";
    const raw=sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const root=document.getElementById("radar");
    if(root && location.hash==="#new-receipt"){
      history.replaceState(null,"",location.pathname+location.search);
      const selection=JSON.parse(raw);
      if(selection && marker && selection.marker===marker && selection.until>=Date.now() && typeof selection.item==="string" && selection.item.length<=100)root.dataset.selected=selection.item;
    }
    for(const link of document.querySelectorAll("a.receipt")){
      link.addEventListener("click",e=>{
        if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
        try{sessionStorage.setItem(key,JSON.stringify({marker,item:link.dataset.item,until:Date.now()+60000}))}catch{}
      });
    }
  }catch{}
  try{
    const channel=new BroadcastChannel("butler-account");
    const marker="${marker}";
    channel.onmessage=e=>{if(e.data!==marker)window.dispatchEvent(new Event("butler-session-changed"))};
    channel.postMessage(marker);
    window.addEventListener("pagehide",()=>channel.close(),{once:true});
  }catch{}`;
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${brand}</title><style nonce="${nonce}">${style}${radarStyle}</style></head>
  <body><nav><a href="/${path}"><svg width="30" height="30" aria-hidden="true" viewBox="0 0 32 32"><rect width="32" height="32" rx="10" fill="#006ad7"/><path d="M6 14 16 6l10 8v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM12 17l3 3 6-6" fill="none" stroke="white" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>${brand}</a><a href="?lang=${zh ? "en" : "zh"}${shopping ? "&amp;view=shopping" : returns ? "&amp;view=returns" : family ? "&amp;view=purchases" : ""}">${zh ? "English" : "中文"}</a>${logout}</nav>${tabs}<main>${body}</main>
  ${user ? '<p class="account-note">' + t("家庭库存和清单只读。小票只存在本机，点「记入家庭」可分享选定信息。私信「关闭网页登录」可解除所有网页绑定。", "Pantry and list are read-only. Receipts stay on this device. Only reviewed purchase details can be shared. Text “disable web login” to remove all web links.") + "</p>" : ""}<script nonce="${nonce}">${notify}\n${radarScript}</script></body></html>`;
  return new Response(html, {
    headers: {
      ...headers,
      "Referrer-Policy": "same-origin",
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com https://appleid.apple.com`,
    },
  });
}
