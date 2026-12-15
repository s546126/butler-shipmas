// Arrival broadcast. An iPhone "Arrive" automation posts the store name with
// the member's own token; Butler texts the rest of the household and, for 30
// minutes, sends the shopper the updated list each time someone adds to it.
// No coordinates are accepted or stored. Linq only delivers to people who
// have texted Butler first, so only members who have messaged Butler since
// this feature launched can receive a broadcast.

import type { GuardClient, Person } from "./preview-guard";
import { LIMITS } from "./preview-guard";
import { name as catalogName } from "./core";
import type { Lang } from "./locale";

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// Separate keys for separate purposes, all derived from one Worker secret.
async function derived(secret: string, label: string) {
  const root = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", root, enc.encode(label)));
}
async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    await derived(secret, "butler-arrive-token-v1"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
async function aesKey(secret: string, label = "butler-chat-seal-v1") {
  return crypto.subtle.importKey(
    "raw",
    await derived(secret, label),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

// ---- Member arrive tokens: signed, revocable by bumping the version. ----

export async function issueArriveToken(secret: string, handle: string, ver: number) {
  const body = b64url(enc.encode(JSON.stringify({ h: handle, v: ver })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)));
  return "a1." + body + "." + b64url(sig);
}

export async function readArriveToken(secret: string, token: unknown) {
  if (typeof token !== "string" || token.length > 300) return;
  const [v, body, sig, extra] = token.trim().split(".");
  if (v !== "a1" || !body || !sig || extra !== undefined) return;
  try {
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), unb64url(sig), enc.encode(body))))
      return;
    const claims = JSON.parse(new TextDecoder().decode(unb64url(body)));
    if (typeof claims?.h !== "string" || !Number.isInteger(claims.v) || claims.v < 0) return;
    return claims as { h: string; v: number };
  } catch {
    return;
  }
}

// ---- Linq chat ids, sealed at rest. ----

export async function sealChat(secret: string, chat: string, label?: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret, label), enc.encode(chat)),
  );
  return b64url(iv) + "." + b64url(ct);
}
export async function openChat(secret: string, sealed?: string, label?: string) {
  if (!sealed) return;
  try {
    const [iv, ct] = sealed.split(".");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64url(iv) },
      await aesKey(secret, label),
      unb64url(ct),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return;
  }
}

// ---- Arrival links: https://butler.vvtao.app/a/<code> ----
// The code is a random credential (12 base62 characters, about 71 bits), not
// a sequence. The guard stores only its keyed hash, mapped to the member, and
// the code itself sealed so the same link can be sent again on request.

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export const LINK_CODE = /^[0-9A-Za-z]{10,16}$/;
const LINK_SEAL = "butler-arrive-link-seal-v1";

export function newLinkCode(length = 12) {
  let out = "";
  while (out.length < length)
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2)))
      if (b < 248 && out.length < length) out += B62[b % 62];
  return out;
}

export async function linkHash(secret: string, code: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    await derived(secret, "butler-arrive-link-v1"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(code)));
  return b64url(mac.slice(0, 18));
}
export const sealLink = (secret: string, code: string) => sealChat(secret, code, LINK_SEAL);
export const openLink = (secret: string, sealed?: string) => openChat(secret, sealed, LINK_SEAL);

// ---- Copy ----

const zh = (l: string) => l === "zh";
export const copy = {
  someone: (l: string) => (zh(l) ? "家人" : "A family member"),
  broadcast: (l: string, who: string, store: string, list: string) =>
    zh(l)
      ? `${who}到 ${store} 了，要带什么直接回这条（30 分钟内有效）。\n${list}`
      : `${who} is at ${store}. Reply with anything to add in the next 30 min.\n${list}`,
  update: (l: string, adders: string, list: string) =>
    zh(l) ? `${adders}刚加了东西。\n${list}` : `${adders} just added to the list.\n${list}`,
  list: (l: string, items: string) =>
    items ? (zh(l) ? "🛒 要买：" + items : "🛒 To buy: " + items) : zh(l) ? "🛒 清单是空的。" : "🛒 The list is empty.",
  by: (l: string, item: string, who: string) => (zh(l) ? `${item}（${who}加的）` : `${item} (from ${who})`),
  card: (l: string, named: boolean) =>
    zh(l)
      ? "点下面的快捷指令安装「Butler 到店通知」，再打开 快捷指令→自动化→到达，选常去的店、选「立即运行」、运行它。到店时它会给我发「📍 到店了」，我来通知家人。" +
        (named ? "" : "想让家人看到称呼，发「到店设置 妈妈」。")
      : "Tap the Shortcut below to add \"Butler Arrival\", then in Shortcuts → Automation → Arrive pick your usual store, choose Run Immediately and run it. On arrival it texts me \"📍 Arrived\" and I tell your family." +
        (named ? "" : " To show your name, text \"arrive key Mom\"."),
  cardRecent: (l: string) =>
    zh(l)
      ? "快捷指令刚发过，往上翻点一下就能安装。要重新发，回「重发快捷指令」。"
      : "I sent the Shortcut recently; scroll up and tap it to add it. Text \"resend shortcut\" to get it again.",
  installed: (l: string) =>
    zh(l)
      ? "到店通知已经装好了，到店时会自动告诉家人。换了手机就回「重发快捷指令」。"
      : "Arrival alerts are set up; your family hears when you reach the store. New phone? Text \"resend shortcut\".",
  defaultStore: (l: string) => (zh(l) ? "超市" : "the store"),
  postOnly: (l: string) =>
    zh(l) ? "快捷指令里把「获取 URL 内容」的方法改成 POST。" : "Set the method of Get Contents of URL to POST.",
  badLink: (l: string) =>
    zh(l)
      ? "这个到店链接无效或已作废。给 Butler 发「到店设置」重新设置。"
      : "This arrival link is invalid or revoked. Text Butler \"arrival setup\" to set up again.",
  arriveFailed: (l: string, reason?: string) =>
    reason === "recent"
      ? zh(l) ? "15 分钟内已经通知过家人了。" : "The family was told in the last 15 minutes."
      : reason === "stopped"
        ? zh(l) ? "你已退订（STOP）。给 Butler 发任意消息即可恢复。" : "You opted out with STOP. Text Butler anything to resume."
        : zh(l) ? "现在发不出去，请稍后再试。" : "Couldn't send right now. Try again later.",
  arriveResult: (l: string, r: { notified: number; waiting: number; names: string[]; test?: true }) => {
    const who = r.names.join(zh(l) ? "、" : ", ");
    const wait = r.waiting
      ? zh(l)
        ? `另有 ${r.waiting} 位家人还没给 Butler 发过消息，收不到。`
        : ` ${r.waiting} more family member(s) haven't texted Butler yet and can't get it.`
      : "";
    if (r.test)
      return r.names.length
        ? (zh(l) ? `测试通过，没有发短信。到店时会通知：${who}。` : `Test OK, nothing was sent. On arrival Butler will text: ${who}.`) + wait
        : (zh(l) ? "测试通过，但还没有家人能收到。" : "Test OK, but no family member can receive it yet.") + wait;
    return (r.notified
      ? zh(l) ? `已通知 ${r.notified} 位家人。` : `Told ${r.notified} family member(s).`
      : zh(l) ? "没有家人能收到。" : "No family member could be told.") + wait;
  },
  revoked: (l: string) =>
    zh(l) ? "到店链接和口令已作废。需要时发「到店设置」重新设置。" : "Arrival links and keys revoked. Text \"arrival setup\" to set up again.",
};

// "到店设置" / "到店口令 妈妈" / "arrive key Mom" / "arrival setup" ask for the
// Shortcut (and may set the display name); "重发快捷指令" / "resend shortcut"
// sends it again; "撤销到店口令" / "revoke arrive key" revokes links and keys.
// "📍 到店了", "📍 到 Costco 了" or "📍 Arrived at Costco" is the Shortcut
// reporting an arrival from the member's own phone.
export type ArriveCommand =
  | { kind: "setup"; name?: string; force?: boolean }
  | { kind: "revoke" }
  | { kind: "arrived"; store?: string };

export function arriveCommand(text: string): ArriveCommand | undefined {
  const s = text.trim();
  if (/^(?:撤销到店口令|revoke arrive key)$/i.test(s)) return { kind: "revoke" };
  if (/^(?:重发快捷指令|resend shortcut)$/i.test(s)) return { kind: "setup", force: true };
  const pin = s.match(/^📍\s*(.*)$/su);
  if (pin) {
    const rest = pin[1].trim();
    const named =
      rest.match(/^到\s*(.+?)\s*(?:了|啦)?[。.!！]?$/u)?.[1] ??
      rest.match(/^arrived\s+at\s+(.+?)[.!]?$/i)?.[1];
    const plain = /^(?:到店了|到了|arrived[.!]?)?$/i.test(rest);
    const store = plain ? undefined : cleanStore(named ?? rest);
    return { kind: "arrived", store: store && !/^店$/.test(store) ? store : undefined };
  }
  const m = s.match(/^(?:到店口令|到店设置|arrive key|arrival setup)(?:\s+(.{1,20}))?$/i);
  if (!m) return;
  const name = m[1]?.replace(/[\u0000-\u001f<>]/g, "").trim();
  return { kind: "setup", name: name || undefined };
}

export function cleanStore(raw: unknown) {
  if (typeof raw !== "string") return;
  const s = raw.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
  return s && [...s].length <= 40 ? s : undefined;
}

export interface ListRow {
  key: string;
  name: string;
  added_by: string | null;
  added_at: number;
}

// Items added by someone other than the shopper since the arrival are
// labelled with who added them.
export function summarise(
  l: Lang,
  rows: ListRow[],
  names: Record<string, string>,
  since?: { at: number; by: string },
) {
  const items = rows.map((r) => {
    const item = catalogName(r.key, l, r.name);
    const fresh = since && r.added_by && r.added_by !== since.by && r.added_at >= since.at / 1000;
    return fresh ? copy.by(l, item, names[r.added_by!] ?? copy.someone(l)) : item;
  });
  return copy.list(l, items.join(" · "));
}

export const displayName = (p: Person | undefined, l: string) => p?.name || copy.someone(l);

export { LIMITS };
export type { GuardClient };
