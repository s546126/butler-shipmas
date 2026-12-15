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
import { durableGuard, type GuardClient } from "./preview-guard";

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

async function pseudonym(secret: string, sender: string) {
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
  const rules = parse(text);
  // Linq needs a reply within 15 s, so the model chain gets at most 7 s.
  const p =
    stop || start
      ? rules
      : ((await understandWithModels(text, env, guardOf(env), 7000).catch(() => undefined)) ?? rules);
  const { m } = await db.member(id, thread, p.lang, stop);
  if (stop) {
    await db.run("DELETE FROM shopping_choices WHERE handle=?", id);
    await db.run("DELETE FROM shopping_exports WHERE handle=?", id);
    return;
  }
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
  }
  return { member: { ...m, chat_id: chat }, answer, action, menu };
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
                const [user, reply] = translated?.[r.text] ?? summaries[r.text];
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
      return json({ ok: true });
    });
  },
} satisfies ExportedHandler<Settings>;
