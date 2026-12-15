import { type Store, type Member, type Item, name, qty } from "./core";
import { digest } from "./private-links";
import { local } from "./schedule";

// The household, not the OAuth provider or device, defines a reporter's identity.
export function reporterKey(h: number, handle: string) {
  return digest(JSON.stringify(["family-reporter-v1", h, handle]));
}
export function formGuard(session: string) {
  return digest("family-purchase-form:" + session);
}

// Called only by the existing explicit 'bought' transition, in the same database transaction.
// No store is assumed from a shopping assignment, trip claim or check-in.
export function purchaseStatement(
  db: Store,
  m: Member,
  reporter: string,
  i: Item,
) {
  // The pantry normalizes individual eggs to a unitless counter.
  const amount =
    qty(i, m.lang) +
    (i.key === "egg" && m.lang === "zh" && i.qty != null && !i.unit
      ? "个"
      : "");
  return db.stmt(
    `INSERT INTO family_purchases
    (id,household_id,reporter_key,item,quantity,logged_day,recorded_at,source)
    SELECT ?,m.household_id,?,?,?,?,?,'sms'
    FROM members m WHERE m.handle=? AND m.household_id=? AND m.opted_out=0`,
    crypto.randomUUID().replaceAll("-",""),
    reporter,
    name(i.key, m.lang, i.name),
    amount,
    local(db.now).toISODate(),
    db.now,
    m.handle,
    m.household_id,
  );
}

const active = `FROM web_sessions s JOIN web_links l ON l.subject=s.subject
  JOIN members m ON m.handle=l.handle AND m.household_id=l.household_id
  WHERE s.digest=? AND s.expires_at>? AND m.opted_out=0`;
export async function directory(
  db: Store,
  session: string,
  h: number,
  handle: string,
  page: number,
  mode: string,
) {
  const now = local(db.now);
  const filter =
    mode === "soon"
      ? "AND best_before BETWEEN ? AND ?"
      : mode === "late"
        ? "AND best_before <> '' AND best_before < ?"
        : "";
  const bounds =
    mode === "soon"
      ? [now.toISODate(), now.plus({ days: 7 }).toISODate()]
      : mode === "late"
        ? [now.toISODate()]
        : [];
  const order = filter
    ? "best_before"
    : "coalesce(nullif(purchased,''),logged_day) DESC";
  const reporter = await reporterKey(h, handle);
  // Check the session again in the read. Never serialize handles or household ids.
  const result = await db.rows<{
    reporter: string;
    recorded_at: number;
    [key: string]: unknown;
  }>(
    `SELECT id,reporter_key AS reporter,buyer,item,quantity,shop,purchased,best_before AS "bestBefore",recorded_at,source,revision
     FROM family_purchases WHERE household_id=? AND EXISTS(SELECT 1 ${active} AND m.household_id=? AND m.handle=?)
     ${filter} ORDER BY ${order},recorded_at DESC,id LIMIT 51 OFFSET ?`,
    h,
    session,
    db.now,
    h,
    handle,
    ...bounds,
    page * 50,
  );
  return {
    more: result.length > 50,
    rows: result
      .slice(0, 50)
      .map(({ reporter: owner, recorded_at, ...fields }) => ({
        ...fields,
        mine: owner === reporter,
        recorded: local(recorded_at).toFormat("yyyy-MM-dd HH:mm"),
      })),
  };
}

const clean = (s: string, max: number) =>
  s.length <= max &&
  !/[\u0000-\u001f\u007f<>@]/u.test(s) &&
  !/(?:\p{Nd}[\s()+./-]*){7}/u.test(s.normalize("NFKC")) &&
  !s.includes("://");
function day(s: string) {
  return (
    /^[1-9]\d{3}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export async function savePurchase(db: Store, req: Request, session: string) {
  if (!session) return 403;
  if (
    req.headers.get("Content-Type")?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    return 415;
  if (Number(req.headers.get("Content-Length")) > 4096) return 413;
  const raw = await req.text();
  if (raw.length > 4096) return 413;
  const data = new URLSearchParams(raw);
  const get = (k: string) => (data.get(k) ?? "").trim();
  const op = get("operation"),
    id = get("id"),
    version = get("revision");
  const allowed = [
    "guard",
    "operation",
    "id",
    "revision",
    "buyer",
    "item",
    "quantity",
    "shop",
    "purchased",
    "bestBefore",
  ];
  for (const [key] of data)
    if (!allowed.includes(key) || data.getAll(key).length !== 1) return 400;
  if (get("guard") !== (await formGuard(session))) return 403;
  if (
    !/^[a-f0-9]{32}$/.test(id) ||
    !/^\d{1,9}$/.test(version) ||
    !["save", "remove"].includes(op)
  )
    return 400;
  const actor = await db
    .stmt(`SELECT m.household_id AS h,m.handle ${active}`, session, db.now)
    .first<{ h: number; handle: string }>();
  if (!actor) return 403;
  const { h, handle } = actor;
  const reporter = await reporterKey(h, handle);
  const auth = [session, db.now, h, handle];
  const owner = `WHERE id=? AND revision=? AND reporter_key=? AND household_id=?
    AND EXISTS(SELECT 1 ${active} AND m.household_id=? AND m.handle=?)`;
  const params = [id, Number(version), reporter, h, ...auth];
  if (op === "remove")
    return (await db.run("DELETE FROM family_purchases " + owner, ...params))
      ? 200
      : 409;
  const item = get("item"),
    quantity = get("quantity"),
    buyer = get("buyer"),
    shop = get("shop"),
    purchased = get("purchased"),
    best = get("bestBefore");
  if (
    !item ||
    !clean(item, 100) ||
    !clean(shop, 80) ||
    !clean(buyer, 24) ||
    !clean(quantity, 40) ||
    (quantity &&
      (!/^\d+(?:\.\d+)?(?:\s*[^\d\s.][^\d]*)?$/u.test(quantity) ||
        parseFloat(quantity) <= 0)) ||
    (purchased &&
      (!day(purchased) || purchased > local(db.now).toISODate()!)) ||
    (best && (!day(best) || best < purchased))
  )
    return 400;
  const values = [buyer, item, quantity, shop, purchased, best];
  if (Number(version) > 0) {
    return (await db.run(
      `UPDATE family_purchases SET buyer=?,item=?,quantity=?,shop=?,purchased=?,best_before=?,revision=revision+1 ${owner}`,
      ...values,
      ...params,
    ))
      ? 200
      : 409;
  }
  const count = await db.run(
    `INSERT INTO family_purchases
    (id,household_id,reporter_key,buyer,item,quantity,shop,purchased,best_before,logged_day,recorded_at,source)
    SELECT ?,m.household_id,?,?,?,?,?,?,?,?,?,'entry' ${active} AND m.household_id=? AND m.handle=?
    ON CONFLICT(id) DO NOTHING`,
    id,
    reporter,
    ...values,
    local(db.now).toISODate(),
    db.now,
    ...auth,
  );
  return count ? 200 : 409;
}
