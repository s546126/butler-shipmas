import { DAY, type Item, type Lang, type Member, type Store } from "./core";
import { privateOrigin, digest, newToken } from "./private-links";
import { shoppingTitle } from "./shopping-export";
import { storeName } from "./shopping-trips";
import { storesPage } from "./stores-page";

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
const json = (data: object, status = 200) =>
  Response.json(data, { status, headers });
const deny = () => json({ notify: false }, 401);
const bad = () => json({ notify: false }, 400);

export async function issueStores(db: Store, m: Member) {
  const token = "shops1_" + newToken();
  const changed = await db.run(
    `INSERT INTO store_admin(handle,household_id,chat_id,digest,expires_at)
     SELECT handle,household_id,chat_id,?,? FROM members
     WHERE handle=? AND household_id=? AND chat_id=? AND opted_out=0
     ON CONFLICT(handle) DO UPDATE SET household_id=excluded.household_id,chat_id=excluded.chat_id,
       digest=excluded.digest,expires_at=excluded.expires_at`,
    await digest(token),
    db.now + 600,
    m.handle,
    m.household_id,
    m.chat_id,
  );
  if (!changed) return "";
  return (
    (m.lang === "zh"
      ? "管理家庭常用门店和个人快捷指令（10 分钟有效，请勿转发）"
      : "Manage household stores and your shortcuts. Private link, 10 min. Do not forward.") +
    "\n" +
    privateOrigin(db) +
    "/stores#" +
    token
  );
}

// Recheck membership inside each write, including the original private chat.
// A new admin link invalidates the previous one. It is never a device key.
const session = `FROM store_admin a
 JOIN members m ON m.handle=a.handle AND m.household_id=a.household_id AND m.chat_id=a.chat_id
 WHERE a.digest=? AND a.expires_at>? AND m.opted_out=0`;
const active = "SELECT a.household_id " + session;
type Body = Record<string, unknown>;
function fields(b: Body, ...names: string[]) {
  return (
    Object.keys(b).length === names.length &&
    names.every((k) => typeof b[k] === "string")
  );
}

async function manage(db: Store, key: string, b: Body) {
  if (!/^shops1_[\w-]{43}$/.test(key)) return deny();
  const args = [await digest(key), db.now];
  const user = await db
    .stmt("SELECT a.handle,m.lang " + session, ...args)
    .first<{ handle: string; lang: string }>();
  if (!user) return deny();
  const id = typeof b.id === "string" ? b.id : "";
  const label =
    typeof b.label === "string" ? b.label.trim().replace(/\s+/g, " ") : "";
  const labelValid = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} &'’_.()\-]{0,39}$/u.test(
    label,
  );
  const target = `id=? AND household_id=(${active})`;
  const targetArgs = [id, ...args];
  let result: number;
  switch (b.action) {
    case "list": {
      if (!fields(b, "action")) return bad();
      const stores = await db.rows(
        `SELECT f.id,f.label,f.store,CAST(EXISTS(SELECT 1 FROM store_devices d
         WHERE d.favorite_id=f.id AND d.handle=? AND d.expires_at>?) AS INTEGER) AS enabled
         FROM favorite_stores f WHERE f.household_id=(${active}) ORDER BY label`,
        user.handle,
        db.now,
        ...args,
      );
      return json({ stores });
    }
    case "add": {
      if (!fields(b, "action", "label", "store") || !labelValid) return bad();
      const store = storeName(String(b.store));
      if (!store) return bad();
      result = await db.run(
        `INSERT INTO favorite_stores(id,household_id,label,store)
         SELECT ?,a.household_id,?,? FROM store_admin a WHERE a.household_id=(${active}) AND a.handle=? ON CONFLICT DO NOTHING`,
        crypto.randomUUID(),
        label,
        store,
        ...args,
        user.handle,
      );
      break;
    }
    case "rename": {
      if (!fields(b, "action", "id", "label") || !labelValid) return bad();
      try {
        result = await db.run(
          `UPDATE favorite_stores SET label=? WHERE ${target}
           AND NOT EXISTS (SELECT 1 FROM favorite_stores other
             WHERE other.household_id=favorite_stores.household_id AND other.id<>favorite_stores.id AND other.label=?)`,
          label,
          ...targetArgs,
          label,
        );
      } catch (err) {
        // A concurrent rename can win after the check on PostgreSQL.
        if ((err as { code?: string }).code !== "23505") throw err;
        result = 0;
      }
      break;
    }
    case "remove": {
      if (!fields(b, "action", "id")) return bad();
      result = await db.run(
        `DELETE FROM favorite_stores WHERE ${target}`,
        ...targetArgs,
      );
      break;
    }
    case "revoke": {
      if (!fields(b, "action", "id")) return bad();
      result = await db.run(
        `DELETE FROM store_devices WHERE handle=? AND favorite_id IN
       (SELECT id FROM favorite_stores WHERE ${target})`,
        user.handle,
        ...targetArgs,
      );
      break;
    }
    case "enable": {
      if (
        !fields(b, "action", "id", "scope") ||
        b.scope !== "store-list-and-photo-reminder"
      )
        return bad();
      const credential = "visit1_" + newToken();
      const expires = db.now + 90 * DAY;
      result = await db.run(
        `INSERT INTO store_devices(favorite_id,handle,digest,lang,expires_at)
        SELECT id,?,?,?,? FROM favorite_stores WHERE ${target}
        ON CONFLICT(favorite_id,handle) DO UPDATE SET digest=excluded.digest,lang=excluded.lang,
          expires_at=excluded.expires_at,notify_after=0,leave_until=0`,
        user.handle,
        await digest(credential),
        user.lang,
        expires,
        ...targetArgs,
      );
      if (result) return json({ credential, storeId: id, expires });
      break;
    }
    default:
      return bad();
  }
  return result ? json({ ok: true }) : json({ ok: false }, 409);
}

// Keep only short-lived gates. A leave alert requires a prior non-empty check,
// even if someone has since reported the items bought.
async function visit(db: Store, key: string, id: string, leave: boolean) {
  if (!/^visit1_[\w-]{43}$/.test(key) || !/^[a-f0-9-]{36}$/.test(id))
    return deny();
  const args = [await digest(key), id, db.now];
  const eligible = `digest=? AND favorite_id=? AND expires_at>? AND EXISTS(
    SELECT 1 FROM members m JOIN favorite_stores f ON f.household_id=m.household_id
    WHERE m.handle=store_devices.handle AND m.opted_out=0 AND f.id=store_devices.favorite_id)`;
  const access = db.stmt(
    `SELECT lang FROM store_devices WHERE ${eligible}`,
    ...args,
  );
  if (leave) {
    const [grant, once] = await db.batch([
      access,
      db.stmt(
        `UPDATE store_devices SET leave_until=0 WHERE ${eligible} AND leave_until>?`,
        ...args,
        db.now,
      ),
    ]);
    if (!grant.results.length) return deny();
    if (!once.meta.changes) return json({ notify: false });
    return json({
      notify: true,
      message:
        (grant.results[0] as { lang: Lang }).lang === "zh"
          ? "离店了，记得拍商品或小票。打开「采购拍照」记录。"
          : "Leaving the store? Run Grocery Photo to save a product or receipt photo.",
    });
  }
  const matches = `FROM favorite_stores f JOIN shopping s
    ON s.household_id=f.household_id AND s.store=f.store WHERE f.id=store_devices.favorite_id`;
  const [grant, gate, items] = await db.batch([
    access,
    db.stmt(
      `UPDATE store_devices SET notify_after=?,leave_until=?
      WHERE ${eligible} AND notify_after<=? AND EXISTS(SELECT 1 ${matches})`,
      db.now + 3600,
      db.now + 3 * 3600,
      ...args,
      db.now,
    ),
    db.stmt(
      `SELECT s.key,s.name,s.qty,s.unit FROM store_devices
      JOIN favorite_stores f ON f.id=store_devices.favorite_id
      JOIN shopping s ON s.household_id=f.household_id AND s.store=f.store
      WHERE ${eligible} ORDER BY s.added_at,s.rowid`,
      ...args,
    ),
  ]);
  if (!grant.results.length) return deny();
  if (!gate.meta.changes) return json({ notify: false });
  const lang = (grant.results[0] as { lang: Lang }).lang;
  const list = items.results
    .map((row) => shoppingTitle(row as unknown as Item, lang))
    .join("\n");
  const count = items.results.length;
  return json({
    notify: true,
    count,
    list,
    message:
      lang === "zh"
        ? `这家店有 ${count} 项待买。`
        : `${count} item${count === 1 ? "" : "s"} to buy here.`,
  });
}

export async function storesRequest(req: Request, db: Store, zh: boolean) {
  const url = new URL(req.url);
  if (url.protocol !== "https:" || url.search) return bad();
  const admin = url.pathname === "/stores";
  if (admin && (req.method === "GET" || req.method === "HEAD")) {
    const nonce = crypto.randomUUID();
    return new Response(req.method === "HEAD" ? null : storesPage(zh, nonce), {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    });
  }
  if (req.method !== "POST") return json({ notify: false }, 405);
  if (
    !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "") ||
    Number(req.headers.get("content-length")) > 512
  )
    return bad();
  const raw = await req.text();
  if (raw.length > 512) return bad();
  let b: Body;
  try {
    b = JSON.parse(raw);
  } catch {
    return bad();
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return bad();
  const key =
    /^Bearer ([\w-]+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  if (admin) return manage(db, key, b);
  if (!fields(b, "storeId")) return bad();
  return visit(db, key, String(b.storeId), url.pathname === "/stores/leave");
}
