import { DAY, type Member, type Store } from "./core";
import { digest, newToken, privateOrigin } from "./private-links";
import { noItems } from "./shopping-trips";
import { arrivalPage } from "./arrival-page";

export async function setupArrival(db: Store, m: Member, store: string) {
  const token = "pair1_" + newToken();
  const origin = privateOrigin(db);
  // A new opt-in replaces this member's previous setup or device. Do not
  // replace anything if the requested store doesn't have an assignment.
  const issued = await db.run(
    `INSERT INTO arrival_access(handle,household_id,store,store_id,lang,digest,stage,expires_at)
     SELECT handle,household_id,?,?,?,?, 'setup',? FROM members m
     WHERE handle=? AND household_id=? AND chat_id=? AND opted_out=0
       AND EXISTS(SELECT 1 FROM shopping s WHERE s.household_id=m.household_id AND s.store=?)
     ON CONFLICT(handle) DO UPDATE SET household_id=excluded.household_id,store=excluded.store,store_id=excluded.store_id,
       lang=excluded.lang,digest=excluded.digest,stage=excluded.stage,expires_at=excluded.expires_at,notify_after=0`,
    store,
    crypto.randomUUID(),
    m.lang,
    await digest(token),
    db.now + 600,
    m.handle,
    m.household_id,
    m.chat_id,
    store,
  );
  if (!issued) return noItems(m.lang === "zh");
  return (
    (m.lang === "zh"
      ? `设置 ${store} 到店提醒（替换旧设置）。链接 10 分钟内可用一次，请勿转发。撤销请发「关闭到店提醒」。`
      : `Set up arrival alerts for ${store}. Replaces prior setup. Private single-use link, 10 min. Text “disable arrival alerts” to revoke.`) +
    "\n" +
    origin +
    "/arrive/setup#" +
    token
  );
}

export async function revokeArrival(db: Store, m: Member) {
  await db.batch([
    db.stmt(
      "DELETE FROM arrival_access WHERE handle=? AND household_id=?",
      m.handle,
      m.household_id,
    ),
    db.stmt("DELETE FROM store_devices WHERE handle=?", m.handle),
    db.stmt("DELETE FROM store_admin WHERE handle=?", m.handle),
  ]);
  return m.lang === "zh"
    ? "已撤销到店提醒授权。请同时停用手机上的自动化。"
    : "Arrival access revoked. Also turn off the automation on your phone.";
}

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
};
const json = (data: object, status = 200) =>
  Response.json(data, { status, headers });
const denied = () => json({ notify: false }, 401);
const activeMember = `EXISTS(
  SELECT 1 FROM members m WHERE m.handle=arrival_access.handle
  AND m.household_id=arrival_access.household_id AND m.opted_out=0)`;

async function pair(db: Store, token: string) {
  if (!/^pair1_[\w-]{43}$/.test(token)) return denied();
  const device = "arr1_" + newToken();
  // Atomic rotation, so even simultaneous confirms cannot mint two keys.
  const row = await db
    .stmt(
      `UPDATE arrival_access SET digest=?, stage='device', expires_at=?
     WHERE stage='setup' AND digest=? AND expires_at>? AND ${activeMember}
     RETURNING store_id,store`,
      await digest(device),
      db.now + 90 * DAY,
      await digest(token),
      db.now,
    )
    .first<{ store_id: string; store: string }>();
  return row
    ? json({ credential: device, storeId: row.store_id, store: row.store })
    : denied();
}

async function notify(db: Store, auth: string, id: string) {
  const token = /^Bearer (arr1_[\w-]{43})$/.exec(auth)?.[1];
  if (!token || !/^[a-f0-9-]{36}$/.test(id)) return denied();
  // Database batches are transactional. Only a successful conditional write permits
  // a notification. An empty check never consumes the cooldown.
  const args = [await digest(token), id, db.now];
  const eligible = `stage='device' AND digest=? AND store_id=? AND expires_at>? AND ${activeMember}`;
  const matching =
    "FROM shopping s WHERE s.household_id=arrival_access.household_id AND s.store=arrival_access.store";
  const [access, reserved] = await db.batch([
    db.stmt(
      `SELECT lang,(SELECT count(*) ${matching}) AS n FROM arrival_access WHERE ${eligible}`,
      ...args,
    ),
    db.stmt(
      `UPDATE arrival_access SET notify_after=?
      WHERE ${eligible} AND notify_after<=? AND EXISTS(SELECT 1 ${matching})`,
      db.now + 3600,
      ...args,
      db.now,
    ),
  ]);
  const row = access.results[0] as { lang: string; n: number } | undefined;
  if (!row) return denied();
  if (!reserved.meta.changes) return json({ notify: false });
  const count = Number(row.n);
  return json({
    notify: true,
    count,
    message:
      row.lang === "zh"
        ? `这家店有 ${count} 项待买。请私聊 Butler 查看、认领或导出。`
        : `${count} item${count === 1 ? "" : "s"} to buy here. Text Butler to view, claim or export.`,
  });
}

export async function arrival(
  req: Request,
  db: Store,
  setup: boolean,
  zh: boolean,
) {
  const url = new URL(req.url);
  if (url.protocol !== "https:" || url.search)
    return json({ notify: false }, 400);
  if (setup && (req.method === "GET" || req.method === "HEAD")) {
    const nonce = crypto.randomUUID();
    return new Response(req.method === "HEAD" ? null : arrivalPage(zh, nonce), {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
      },
    });
  }
  if (req.method !== "POST") return json({ notify: false }, 405);
  if (
    !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "") ||
    Number(req.headers.get("content-length")) > 512
  )
    return json({ notify: false }, 400);
  const body = await req.json<Record<string, unknown>>().catch(() => null);
  const value = body?.[setup ? "token" : "storeId"];
  if (!body || Object.keys(body).length !== 1 || typeof value !== "string")
    return json({ notify: false }, 400);
  return setup
    ? pair(db, value)
    : notify(db, req.headers.get("authorization") ?? "", value);
}
