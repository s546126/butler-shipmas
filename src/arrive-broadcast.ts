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
async function aesKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    await derived(secret, "butler-chat-seal-v1"),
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

export async function sealChat(secret: string, chat: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(chat)));
  return b64url(iv) + "." + b64url(ct);
}
export async function openChat(secret: string, sealed?: string) {
  if (!sealed) return;
  try {
    const [iv, ct] = sealed.split(".");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64url(iv) },
      await aesKey(secret),
      unb64url(ct),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return;
  }
}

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
  token: (l: string, token: string, origin: string) =>
    zh(l)
      ? `你的到店口令：\n${token}\n在 iPhone 快捷指令「到达」自动化里用它，设置方法：${origin}/?lang=zh#arrive\n只有给 Butler 发过消息的家人能收到广播。发「撤销到店口令」可作废。`
      : `Your arrival key:\n${token}\nUse it in an iPhone Shortcuts "Arrive" automation. Setup: ${origin}/?lang=en#arrive\nOnly family members who have texted Butler can get the broadcast. Text "revoke arrive key" to cancel it.`,
  revoked: (l: string) => (zh(l) ? "到店口令已作废。需要时再发「到店口令」。" : "Arrival key revoked. Text \"arrive key\" for a new one."),
};

// "到店口令 妈妈" / "arrive key Mom" issues a key (and sets the display name);
// "撤销到店口令" / "revoke arrive key" revokes it.
export function arriveCommand(text: string): { kind: "issue"; name?: string } | { kind: "revoke" } | undefined {
  const s = text.trim();
  if (/^(?:撤销到店口令|revoke arrive key)$/i.test(s)) return { kind: "revoke" };
  const m = s.match(/^(?:到店口令|arrive key)(?:\s+(.{1,20}))?$/i);
  if (!m) return;
  const name = m[1]?.replace(/[\u0000-\u001f<>]/g, "").trim();
  return { kind: "issue", name: name || undefined };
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
