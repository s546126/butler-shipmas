import {
  chooseShoppingOption,
  saveMenu,
  startShoppingCommand,
  type Menu,
} from "./export-menu";
import { offerPoll, inboundVote } from "./export-polls";
import { issueExport } from "./shopping-export";
import { checklistPage, checklistData } from "./sandbox-checklist";
import activity from "./event-activity.json";
import { contactPath, shortcutPath, eventFile } from "./event-files";
import type { Statement } from "./database";
import { Store, tr, type Env } from "./core";
import { Postgres } from "./postgres";
import { verify } from "./index";
import { pantry } from "./pantry";
import { countLinqSender } from "./shipmas";
import { inbound, optOut, deliver } from "./service";
import { sandboxPage, preview, limitedBody } from "./sandbox-page";
import { fast, parse, resolveIntent, type Attempt, type Parsed } from "./parser";
import { directQuery } from "./understand";
import { issueToken, usableSecret } from "./preview-token";
import { durableGuard, type GuardClient, type Person } from "./preview-guard";
import {
  arriveCommand,
  cleanStore,
  copy as arriveCopy,
  displayName,
  LINK_CODE,
  linkHash,
  openChat,
  readArriveToken,
  sealChat,
  summarise,
  type ListRow,
} from "./arrive-broadcast";
import type { Lang } from "./locale";
import { eventOrigin } from "./event-redirect";
import { arrivalPage, pageLang, privateHeaders } from "./arrive-page";

export type Settings = Pick<
  Env,
  "LINQ_API_KEY" | "LINQ_WEBHOOK_SECRET" | "MS_INGEST_KEY" | "ASSETS"
> & {
  HYPERDRIVE?: Pick<Hyperdrive, "connectionString">;
  SANDBOX_ENABLED?: string;
  SANDBOX_LINE?: string;
  SANDBOX_MEMBER_KEY?: string;
  // Model chain shared by texts and the web preview. Keys stay in Worker
  // secrets; nothing about a provider is ever returned to a client.
  AI?: Ai;
  AG_API_KEY?: string;
  AG_BASE_URL?: string;
  NEBIUS_API_KEY?: string;
  PREVIEW_TOKEN_KEY?: string;
  PREVIEW_GUARD?: DurableObjectNamespace;
  PREVIEW_LLM_DAILY?: string;
};

const guardOf = (env: Settings) =>
  env.PREVIEW_GUARD ? durableGuard(env.PREVIEW_GUARD) : undefined;

// Ask the model chain (Nebius, then AG, then Workers AI, with the rules as
// the last resort) about a free-form message. Clear commands take the rules'
// fast path. Each call counts against one daily budget shared by texts and
// the web preview.
export async function understandWithModels(
  text: string,
  env: Settings,
  guard: GuardClient | undefined,
  budgetMs: number,
): Promise<Parsed | undefined> {
  if (!guard || (!env.AI && !env.AG_API_KEY && !env.NEBIUS_API_KEY)) return;
  // Clear commands and plain list or stock questions need no model.
  if (fast(parse(text)) || directQuery(text)) return;
  const cap = Number(env.PREVIEW_LLM_DAILY ?? "300");
  const allowed = await guard.call({
    op: "llm",
    now: Date.now(),
    cap: Number.isFinite(cap) && cap >= 0 ? cap : 300,
  });
  if (!allowed.ok) return;
  // Skip a tier that just timed out or was unreachable, for a few minutes,
  // so each message doesn't wait for it again.
  const skip = new Set(allowed.skip ?? []);
  const chain = {
    AI: env.AI,
    AG_API_KEY: skip.has("ag") ? undefined : env.AG_API_KEY,
    AG_BASE_URL: env.AG_BASE_URL,
    NEBIUS_API_KEY: skip.has("nebius") ? undefined : env.NEBIUS_API_KEY,
  } as unknown as Env;
  const trace: Attempt[] = [];
  const { parsed, source } = await resolveIntent(text, chain, undefined, trace, budgetMs);
  const unreachable = trace
    .filter((a) => a.failure && /^(?:timeout|network_)/.test(a.failure))
    .map((a) => (a.source === "nebius" || a.source === "workers" ? a.source : "ag"));
  if (unreachable.length)
    await guard.call({ op: "report", tiers: [...new Set(unreachable)], now: Date.now() }).catch(() => {});
  if (source === "rules") return;
  return preferRules(parse(text), parsed);
}

// A model sometimes keeps only part of a message ("out of milk and need
// bread" -> milk). When the rules found every item the model did and more,
// keep the rules' reading.
export function preferRules(rules: Parsed, model: Parsed): Parsed {
  const keys = (p: Parsed) => new Set(p.items.map((i) => i.key).filter(Boolean));
  const r = keys(rules),
    m = keys(model);
  return m.size > 0 && r.size > m.size && [...m].every((k) => r.has(k)) ? rules : model;
}

const summaries = {
  start: ["Started a trial", "Sent shopping instructions"],
  need: ["Requested a grocery", "Updated the shopping list"],
  out: ["Ran out of an item", "Added it to the shopping list"],
  shopping: ["Asked for the list", "Returned the current list"],
  bought: ["Reported a purchase", "Updated stock and checked the list"],
  used: ["Used groceries", "Checked what needs restocking"],
  inventory: ["Asked about stock", "Returned a pantry summary"],
  join: ["Requested to join", "Returned a membership decision"],
  invite: ["Requested a family code", "Replied privately"],
  help: ["Asked Butler", "Sent instructions"],
  arrive: ["Arrived at a store", "Told the family"],
  arrive_update: ["Family added to the list", "Sent the shopper the update"],
  arrive_key: ["Asked for an arrival key", "Replied privately"],
} as const;
type Action = keyof typeof summaries;

// Retain only a fixed action name for successful replies. No transcript,
// private family code, phone, chat identifier or grocery name in this mirror.
class TrialStore extends Store {
  // Each webhook owns one PG connection. Keep its event key and all list
  // mutations in one transaction. Only the database work can be replayed.
  override async batch(stmts: Statement[]) {
    return Promise.all(stmts.map((s) => s.run()));
  }
  async once<T>(eventId: string, run: () => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      await this.run("BEGIN ISOLATION LEVEL SERIALIZABLE");
      try {
        const fresh = await this.run(
          "INSERT INTO events VALUES(?,?) ON CONFLICT(event_id) DO NOTHING",
          "shipmas:" + eventId,
          this.now,
        );
        const result = fresh ? await run() : undefined;
        await this.run("COMMIT");
        return result;
      } catch (error) {
        await this.run("ROLLBACK");
        const code = (error as { code?: string }).code;
        if (attempt >= 2 || (code !== "40001" && code !== "40P01")) throw error;
      }
    }
  }

  override log(
    _member: unknown,
    _direction: string,
    action: string,
    status?: string | null,
  ) {
    if (status !== "sent" || !Object.hasOwn(summaries, action))
      return Promise.resolve(0);
    return this.run(
      "INSERT INTO messages(direction,text,status,created_at) VALUES('shipmas',?,'sent',?)",
      action,
      this.now,
    );
  }
}

export async function pseudonym(secret: string, sender: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode("shipmas:member:" + sender),
  );
  return "shipmas:" + btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function intro(zh: boolean) {
  return zh
    ? "家庭采购试玩。试发「鸡蛋没了」，再发「导出采购清单」逐项勾选。回「邀请码」邀请家人，回 STOP 停止。"
    : "Try “Out of eggs”, then “Export shopping list” to check off items. Text INVITE to share with family. STOP to opt out.";
}

function checklistLink(text: string) {
  return text.replace(
    "https://butler.vvtao.app/export#",
    "https://butler.vvtao.app/checklist#",
  );
}

async function prepareReply(
  db: TrialStore,
  env: Settings,
  info: NonNullable<ReturnType<typeof inbound>>,
) {
  const { text, chat, handle, suppress } = info;
  const id = await pseudonym(env.SANDBOX_MEMBER_KEY!, handle);
  const thread = await pseudonym(env.SANDBOX_MEMBER_KEY!, "chat:" + chat);
  const stop = suppress || optOut(text.toUpperCase()) || optOut(text);
  const start = /^(start|开始)$/i.test(text);
  if (
    !stop &&
    !start &&
    (await db
      .stmt("SELECT opted_out FROM members WHERE handle=?", id)
      .first<number>("opted_out"))
  )
    return;
  if (!stop && /^\d+$/.test(text)) {
    const pick = await chooseShoppingOption(db, id, thread, {
      number: Number(text),
    });
    if (!pick) return;
    return {
      member: { ...pick.m, chat_id: chat },
      action: "shopping" as const,
      answer: checklistLink(pick.reply.text),
      menu: pick.reply.menu,
    };
  }
  const command = stop || start ? undefined : arriveCommand(text);
  const rules = parse(text);
  const { m } = await db.member(id, thread, rules.lang, stop);
  if (stop) {
    await db.run("DELETE FROM shopping_choices WHERE handle=?", id);
    await db.run("DELETE FROM shopping_exports WHERE handle=?", id);
    return;
  }
  const guard = guardOf(env);
  // Keep this member's Linq chat, sealed, so a family arrival can reach them.
  if (guard) await rememberChat(guard, env, id, chat);
  const lang: Lang = /\p{Script=Han}/u.test(text) ? "zh" : m.lang ?? rules.lang;
  // While someone is at the store, a family member's reply is a request:
  // a bare "milk" or "面包和鸡蛋" goes on the list.
  const arrival =
    guard && !start && !command
      ? await guard
          .call({ op: "arrival", household: String(m.household_id), now: Date.now() })
          .then((r) => (r.ok ? r.arrival : undefined))
          .catch(() => undefined)
      : undefined;
  const collecting = arrival && arrival.by !== id ? arrival : undefined;
  const asked =
    collecting && !/\b(?:bought|got|have|had|used|ate|out of|finished)\b|买了|用了|吃了|没了|用完|还有|家里/i.test(text)
      ? parse((/\p{Script=Han}/u.test(text) ? "要买" : "need ") + text)
      : undefined;
  // Linq needs a reply within 15 s, so the model chain gets at most 7 s.
  let p =
    asked?.intent === "need" && asked.items.length
      ? asked
      : start || command
        ? rules
        : ((await understandWithModels(text, env, guard, 7000).catch(() => undefined)) ?? rules);
  if (command && guard) {
    const reply = (answer: string, media?: string, action: Action = "arrive_key") => ({
      member: { ...m, chat_id: chat },
      action,
      answer,
      media,
      menu: undefined,
    });
    if (command.kind === "revoke") {
      await guard.call({ op: "person-set", handle: id, bump: true });
      return reply(arriveCopy.revoked(lang));
    }
    const now = Date.now();
    const found = await guard.call({ op: "person", handles: [id] });
    const me = found.ok ? found.people?.[id] : undefined;
    if (command.kind === "arrived") {
      // The Shortcut reports from the member's own phone, so the sender is
      // the shopper; no link or key is needed.
      await guard.call({ op: "person-set", handle: id, installed: now });
      const r = await broadcastArrival(db, env, guard, id, me, command.store ?? arriveCopy.defaultStore(lang), false);
      return reply(
        "status" in r
          ? arriveCopy.arriveFailed(lang, (r.body as { error?: string }).error)
          : arriveCopy.arriveResult(lang, r),
        undefined,
        "arrive",
      );
    }
    if (command.name) await guard.call({ op: "person-set", handle: id, name: command.name });
    if (me?.installed && !command.force) return reply(arriveCopy.installed(lang));
    if (!command.force && me?.cardAt && now - me.cardAt < CARD_EVERY_MS) return reply(arriveCopy.cardRecent(lang));
    // Send the Shortcut file, at most once a week unless asked again. Any
    // older signed key stops working once the member moves to the Shortcut.
    await guard.call({ op: "person-set", handle: id, cardAt: now, retire: true });
    return reply(
      arriveCopy.card(lang, !!(command.name || me?.name)),
      eventOrigin + "/Butler-Notify-" + (lang === "zh" ? "zh" : "en") + ".shortcut",
    );
  }
  // A model reading that names items but no list action is a request too.
  if (
    collecting &&
    p.items.length &&
    !["out", "need", "bought", "used", "shopping", "inventory"].includes(p.intent)
  )
    p = { ...p, intent: "need" };
  let after: (() => Promise<void>) | undefined;
  let menu: Menu | undefined;
  let action: Action = "help";
  let answer = intro(p.lang === "zh");
  if (start) action = "start";
  else if (p.intent === "export") {
    const zh = p.lang === "zh";
    action = "shopping";
    const link = await issueExport(db, m, null);
    if (!link) return;
    const choices = await saveMenu(
      db,
      m,
      zh ? "也可以选择导出范围：" : "Choose an export:",
      [
        {
          number: 1,
          label: zh ? "全部商品 · 可勾选" : "All items · checklist",
          action: "category",
        },
        {
          number: 2,
          label: zh ? "按商店筛选" : "Filter by store",
          action: "stores",
        },
      ],
    );
    menu = choices.menu;
    answer =
      (zh
        ? "☑ 点开即可勾选，确认后同步给家人。\n"
        : "☑ Check items and confirm to update your family list.\n") +
      checklistLink(link) +
      "\n\n" +
      choices.text;
  } else if (
    ["export_store", "export_category", "set_store"].includes(p.intent)
  ) {
    const result = await startShoppingCommand(db, m, p);
    if (!result) return;
    action = "shopping";
    answer = checklistLink(result.text);
    menu = result.menu;
  } else if (p.intent === "invite") {
    action = "invite";
    answer = tr(p.lang, "welcome", { code: m.code });
  } else if (p.intent === "join") {
    action = "join";
    // A staging rehearsal may have unrelated households. Only other trial
    // groups can be joined and only while they have a sandbox member.
    const target = await db
      .stmt(
        "SELECT 1 AS ok FROM households h JOIN members m ON m.household_id=h.id WHERE h.code=? AND m.handle LIKE 'shipmas:%' LIMIT 1",
        p.arg,
      )
      .first("ok");
    if (!target) answer = tr(p.lang, "join_bad", { code: p.arg });
    else {
      await db.join(m, p.arg);
      answer =
        p.lang === "zh"
          ? "已加入，发「采购清单」查看共享清单。"
          : "Joined. Text “Shopping list” to see the shared list.";
    }
  } else if (
    ["out", "need", "bought", "used", "shopping", "inventory"].includes(
      p.intent,
    ) &&
    (p.items.length || p.intent === "shopping" || p.intent === "inventory")
  ) {
    action = p.intent as Action;
    answer = (await pantry(db, m, p)).split(tr(p.lang, "list_tail"))[0].trim();
    if (collecting && guard && (action === "need" || action === "out"))
      after = () => pushUpdate(db, env, guard, m.household_id, collecting);
  }
  return { member: { ...m, chat_id: chat }, answer, action, menu, after };
}

const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
const fail = (status: number) => json({ ok: false }, status);

async function withTrial(
  env: Settings,
  work: (store: TrialStore) => Promise<Response>,
) {
  const DB = new Postgres(env.HYPERDRIVE!.connectionString);
  try {
    // No fallback to the household Worker, D1 or a future production PG.
    if (
      !(await DB.prepare(
        "SELECT current_database()='butler_stage' AND current_user='butler_app' AS staging",
      )
        .bind()
        .first<boolean>("staging"))
    )
      return fail(503);
    return await work(
      new TrialStore({
        ASSETS: env.ASSETS,
        DB,
        LINQ_EXPORT_POLLS: "true",
        LINQ_API_KEY: env.LINQ_API_KEY,
        MS_INGEST_KEY: env.MS_INGEST_KEY,
      }),
    );
  } catch {
    return fail(503);
  } finally {
    await DB.close().catch(() => {});
  }
}

const dailyCap = (env: Settings) => {
  const cap = Number(env.PREVIEW_LLM_DAILY ?? "300");
  return Number.isFinite(cap) && cap >= 0 ? cap : 300;
};

async function rememberChat(guard: GuardClient, env: Settings, handle: string, chat: string) {
  if (!env.SANDBOX_MEMBER_KEY) return;
  await guard
    .call({ op: "person-set", handle, chat: await sealChat(env.SANDBOX_MEMBER_KEY, chat) })
    .catch(() => {});
}

const CARD_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

const listRows = (db: TrialStore, household: number) =>
  db.rows<ListRow>(
    "SELECT key,name,added_by,added_at FROM shopping WHERE household_id=? ORDER BY added_at,rowid",
    household,
  );

// Send the shopper the list after someone in the family added to it.
async function pushUpdate(
  db: TrialStore,
  env: Settings,
  guard: GuardClient,
  household: number,
  arrival: { by: string; at: number },
) {
  const shopper = await db
    .stmt("SELECT handle,lang,opted_out FROM members WHERE handle=? AND household_id=?", arrival.by, household)
    .first<{ handle: string; lang: Lang; opted_out: number }>();
  if (!shopper || shopper.opted_out) return;
  const rows = await listRows(db, household);
  const adders = [...new Set(rows.filter((r) => r.added_by && r.added_by !== arrival.by && r.added_at >= arrival.at / 1000).map((r) => r.added_by!))];
  const people = await guard.call({ op: "person", handles: [arrival.by, ...adders] });
  if (!people.ok) return;
  const chat = await openChat(env.SANDBOX_MEMBER_KEY!, people.people?.[arrival.by]?.chat);
  if (!chat) return;
  const l = shopper.lang ?? "en";
  const names = Object.fromEntries(adders.map((h) => [h, displayName(people.people?.[h], l)]));
  const spend = await guard.call({ op: "spend", n: 1, now: Date.now(), cap: dailyCap(env) });
  if (!spend.ok) return;
  await deliver(
    db,
    { handle: shopper.handle, chat_id: chat, household_id: household, lang: l, opted_out: 0, code: "" },
    arriveCopy.update(l, adders.map((h) => names[h]).join(l === "zh" ? "、" : ", ") || arriveCopy.someone(l), summarise(l, rows, names, arrival)),
    "arrive_update",
  );
}

// POST /api/arrive {token, store}: an iPhone "Arrive" automation reports that
// a member reached a store. Only a store name is accepted, never a location.
async function arrive(req: Request, env: Settings, line: string | undefined) {
  const guard = guardOf(env);
  if (!line || !guard || !env.SANDBOX_MEMBER_KEY) return fail(503);
  if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "")) return fail(415);
  const bytes = await limitedBody(req, 1024);
  if (!bytes) return fail(413);
  let body: { token?: unknown; store?: unknown };
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return fail(400);
  }
  const claims = await readArriveToken(env.SANDBOX_MEMBER_KEY, body?.token);
  if (!claims) return fail(401);
  const store = cleanStore(body.store);
  if (!store) return json({ ok: false, error: "store" }, 400);
  const me = await guard.call({ op: "person", handles: [claims.h] });
  if (!me.ok || (me.people?.[claims.h]?.ver ?? 0) !== claims.v) return fail(401);
  return withTrial(env, async (db) => {
    const r = await broadcastArrival(db, env, guard, claims.h, me.people?.[claims.h], store, false);
    return "status" in r ? json(r.body, r.status) : json({ ok: true, notified: r.notified, waiting: r.waiting });
  });
}

interface Household {
  shopper: { handle: string; household_id: number; lang: Lang; opted_out: number };
  others: { handle: string; lang: Lang }[];
  people: Record<string, Person>;
  reachable: { handle: string; lang: Lang; chat: string }[];
}

async function household(db: TrialStore, env: Settings, guard: GuardClient, handle: string): Promise<Household | undefined> {
  const shopper = await db
    .stmt("SELECT handle,household_id,lang,opted_out FROM members WHERE handle=?", handle)
    .first<Household["shopper"]>();
  if (!shopper) return;
  const others = await db.rows<{ handle: string; lang: Lang }>(
    "SELECT handle,lang FROM members WHERE household_id=? AND handle<>? AND opted_out=0",
    shopper.household_id,
    shopper.handle,
  );
  const found = await guard.call({ op: "person", handles: others.map((o) => o.handle) });
  const people = (found.ok && found.people) || {};
  const reachable: Household["reachable"] = [];
  for (const o of others) {
    const chat = await openChat(env.SANDBOX_MEMBER_KEY!, people[o.handle]?.chat);
    if (chat) reachable.push({ ...o, chat });
  }
  return { shopper, others, people, reachable };
}

// Text the rest of the household that `handle` reached `store`. With `test`
// set, report who would be told without texting anyone or spending budget.
async function broadcastArrival(
  db: TrialStore,
  env: Settings,
  guard: GuardClient,
  handle: string,
  me: Person | undefined,
  store: string,
  test: boolean,
): Promise<{ ok: true; notified: number; waiting: number; names: string[]; test?: true } | { status: number; body: unknown }> {
  const h = await household(db, env, guard, handle);
  if (!h) return { status: 401, body: { ok: false } };
  if (h.shopper.opted_out) return { status: 403, body: { ok: false, error: "stopped" } };
  const { shopper, others, reachable, people } = h;
  const l0 = shopper.lang ?? "en";
  const names = reachable.map((r) => displayName(people[r.handle], l0));
  const waiting = others.length - reachable.length;
  if (test) return { ok: true, test: true, notified: 0, waiting, names };
  const now = Date.now();
  const booked = await guard.call({
    op: "arrive",
    household: String(shopper.household_id),
    by: shopper.handle,
    name: displayName(me, l0),
    store,
    now,
    cost: reachable.length,
    cap: dailyCap(env),
  });
  if (!booked.ok)
    return { status: booked.reason === "recent" ? 429 : 503, body: { ok: false, error: booked.reason } };
  const rows = await listRows(db, shopper.household_id);
  let notified = 0;
  for (const r of reachable) {
    const l = r.lang ?? "en";
    const status = await deliver(
      db,
      { handle: r.handle, chat_id: r.chat, household_id: shopper.household_id, lang: l, opted_out: 0, code: "" },
      arriveCopy.broadcast(l, displayName(me, l), store, summarise(l, rows, {})),
      "arrive",
    );
    if (status === "sent" || status === "mock") notified++;
  }
  return { ok: true, notified, waiting, names };
}

// /a/<code>: the member's own setup page. /a/<code>/arrive is what the
// Shortcut calls; /a/<code>/test reports who would be told without texting.
async function arrivalRoute(req: Request, env: Settings, line: string | undefined) {
  const url = new URL(req.url);
  const m = url.pathname.match(/^\/a\/([^/]+)(?:\/(arrive|test))?\/?$/);
  const lang = pageLang(req);
  const plain = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...privateHeaders, "content-type": "application/json; charset=utf-8" },
    });
  const guard = guardOf(env);
  if (!m || !LINK_CODE.test(m[1])) return plain(404, { ok: false });
  if (!line || !guard || !env.SANDBOX_MEMBER_KEY) return plain(503, { ok: false });
  const action = m[2];
  if (!action && !["GET", "HEAD"].includes(req.method)) return plain(405, { ok: false });
  if (action && req.method !== "POST")
    return plain(405, { ok: false, message: arriveCopy.postOnly(lang) });
  const found = await guard.call({
    op: "link",
    hash: await linkHash(env.SANDBOX_MEMBER_KEY, m[1]),
    ip: req.headers.get("cf-connecting-ip") ?? "unknown",
    now: Date.now(),
  });
  if (!found.ok) {
    const status = found.reason === "rate" ? 429 : 404;
    if (!action) return arrivalPage(lang, undefined, status, req.method === "HEAD");
    return plain(status, { ok: false, message: arriveCopy.badLink(lang) });
  }
  const handle = found.handle!;
  const me = found.people?.[handle];
  return withTrial(env, async (db) => {
    if (!action) {
      const h = await household(db, env, guard, handle);
      if (!h) return plain(404, { ok: false });
      return arrivalPage(
        lang,
        {
          name: me?.name,
          others: h.others.length,
          reachable: h.reachable.map((r) => displayName(h.people[r.handle], lang)),
          link: eventOrigin + "/a/" + m[1],
        },
        200,
        req.method === "HEAD",
      );
    }
    let store = cleanStore(url.searchParams.get("store") ?? undefined);
    const bytes = await limitedBody(req, 1024);
    if (!bytes) return plain(413, { ok: false });
    if (bytes.byteLength) {
      try {
        const body = JSON.parse(new TextDecoder().decode(bytes));
        store = cleanStore(body?.store) ?? store;
      } catch {
        // Shortcuts may send an empty form; the store name is optional.
      }
    }
    const r = await broadcastArrival(db, env, guard, handle, me, store ?? arriveCopy.defaultStore(lang), action === "test");
    if ("status" in r) return plain(r.status, { ...(r.body as object), message: arriveCopy.arriveFailed(lang, (r.body as { error?: string }).error) });
    return plain(200, { ...r, message: arriveCopy.arriveResult(lang, r) });
  });
}

export default {
  async fetch(req: Request, env: Settings) {
    const { pathname } = new URL(req.url);
    const publishedLine =
      /^\+[1-9]\d{7,14}$/.test(env.SANDBOX_LINE ?? "") &&
      Date.now() < Date.parse("2027-01-02T08:00:00Z")
        ? env.SANDBOX_LINE
        : undefined;
    const line =
      env.SANDBOX_ENABLED === "true" &&
      env.LINQ_API_KEY?.trim() &&
      env.LINQ_WEBHOOK_SECRET?.trim() &&
      env.HYPERDRIVE?.connectionString &&
      (env.SANDBOX_MEMBER_KEY?.length ?? 0) >= 32
        ? publishedLine
        : undefined;
    if (pathname === "/checklist") {
      if (!line) return fail(410);
      if (req.method === "GET" || req.method === "HEAD")
        return checklistPage(req);
      if (req.method !== "POST") return fail(405);
      if (
        !/^application\/json(?:;|$)/i.test(
          req.headers.get("content-type") ?? "",
        )
      )
        return fail(415);
      const bytes = await limitedBody(req, 32768);
      if (!bytes) return fail(413);
      let body;
      try {
        body = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return fail(400);
      }
      return withTrial(env, (db) => checklistData(db, body));
    }
    if (pathname.startsWith("/a/")) return arrivalRoute(req, env, line);
    if (req.method === "GET" || req.method === "HEAD") {
      if (pathname === "/")
        return sandboxPage(
          req,
          publishedLine,
          !!line,
          usableSecret(env.PREVIEW_TOKEN_KEY) ? await issueToken(env.PREVIEW_TOKEN_KEY) : undefined,
        );
      // A fresh preview session, for a page left open past its token.
      if (pathname === "/api/brain")
        return usableSecret(env.PREVIEW_TOKEN_KEY) && env.PREVIEW_GUARD
          ? json({ token: await issueToken(env.PREVIEW_TOKEN_KEY) })
          : fail(503);
      if (pathname === contactPath || shortcutPath.test(pathname))
        return eventFile(req, line, env.ASSETS);
      if (pathname === "/api/health")
        return json({ ok: true, smsConfigured: !!line });
      if (pathname === "/api/turns") {
        const lang = new URL(req.url).searchParams.get("lang");
        const translated =
          lang && Object.hasOwn(activity, lang)
            ? activity[lang as keyof typeof activity]
            : undefined;
        if (!line) return json({ turns: [] });
        return withTrial(env, async (db) => {
          const rows = await db.rows<{ text: Action }>(
            "SELECT text FROM messages WHERE direction='shipmas' AND status='sent' ORDER BY id DESC LIMIT 5",
          );
          return json({
            turns: rows
              .reverse()
              .filter((r) => Object.hasOwn(summaries, r.text))
              .map((r) => {
                const [user, reply] =
                  (translated as Record<string, readonly string[]> | undefined)?.[r.text] ?? summaries[r.text];
                return { user, reply };
              }),
          });
        });
      }
      return fail(404);
    }
    if (req.method !== "POST") return fail(405);
    if (pathname === "/api/brain") {
      const guard = guardOf(env);
      return preview(req, {
        secret: env.PREVIEW_TOKEN_KEY,
        guard,
        ip: req.headers.get("cf-connecting-ip") ?? "unknown",
        understand: (text) => understandWithModels(text, env, guard, 8000),
      });
    }
    if (pathname === "/api/arrive") return arrive(req, env, line);
    if (pathname !== "/webhook") return fail(404);
    if (!line) return fail(503);
    if (!req.headers.has("webhook-signature")) return fail(401);
    const raw = await limitedBody(req, 128 * 1024);
    if (!raw) return fail(413);
    if (!(await verify(req.headers, raw, env.LINQ_WEBHOOK_SECRET)))
      return fail(401);
    let event;
    try {
      event = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return fail(400);
    }
    const data = event?.data;
    // Linq sends owner_handle:null on votes. Only a known, unexpired poll
    // bound to this pseudonymous chat + sender can authorize a reply.
    const vote = inboundVote(event);
    const unownedVote = vote && data.chat.owner_handle === null;
    if (
      event?.webhook_version !== "2026-02-03" ||
      typeof event.event_id !== "string" ||
      !event.event_id ||
      (!unownedVote && data?.chat?.owner_handle?.handle !== line) ||
      data.chat.is_group !== false ||
      data.is_group ||
      data.direction !== "inbound" ||
      data.sender_handle?.is_me !== false ||
      data.message
    )
      return json({ ok: true });
    const info =
      inbound(event) ?? (vote && { ...vote, text: "", suppress: false });
    if (
      !info ||
      typeof info.handle !== "string" ||
      typeof info.chat !== "string" ||
      (vote &&
        (typeof vote.option !== "string" || typeof vote.poll !== "string")) ||
      info.text.length > 500
    )
      return json({ ok: true });
    return withTrial(env, async (db) => {
      const reply = await db.once(event.event_id, async () => {
        if (!vote) return prepareReply(db, env, info);
        const pick = await chooseShoppingOption(
          db,
          await pseudonym(env.SANDBOX_MEMBER_KEY!, info.handle),
          await pseudonym(env.SANDBOX_MEMBER_KEY!, "chat:" + info.chat),
          vote,
        );
        if (!pick) return;
        return {
          member: { ...pick.m, chat_id: info.chat },
          action: "shopping" as const,
          answer: checklistLink(pick.reply.text),
          menu: pick.reply.menu,
        };
      });
      if (
        reply &&
        !(await db
          .stmt(
            "SELECT opted_out FROM members WHERE handle=?",
            reply.member.handle,
          )
          .first<number>("opted_out"))
      ) {
        const sent = await deliver(
          db,
          reply.member,
          reply.answer,
          reply.action,
          "media" in reply ? reply.media : undefined,
        );
        if (sent === "sent") {
          if (reply.menu)
            await offerPoll(
              db,
              { ...reply.member, handle: info.handle },
              reply.menu,
              event,
            );
          if (!vote) await countLinqSender(db.env, event, info.handle);
        }
      }
      if (reply && "after" in reply && reply.after) await reply.after().catch(() => {});
      return json({ ok: true });
    });
  },
} satisfies ExportedHandler<Settings>;
