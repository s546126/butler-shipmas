import { webEnabled, webCommand } from "./web-login";
import { countLinqSender } from "./shipmas";
import { shoppingCommand } from "./export-commands";
import {
  chooseShoppingOption,
  startShoppingCommand,
  type ShoppingReply,
} from "./export-menu";
import { inboundVote, offerPoll } from "./export-polls";
import { detect } from "./locale";
import { Store, DAY, tr, type Member, type Chore } from "./core";
import { interpret, type Parsed } from "./parser";
import { order, takeout } from "./links";
import { chores, titleFor } from "./chores";
import { local, next, type Rule } from "./schedule";
import { pantry } from "./pantry";
import { menu } from "./menu";
export interface EventData {
  event_type?: string;
  event_id?: string;
  data?: {
    from?: string;
    from_handle?: { handle: string };
    chat_id?: string;
    is_from_me?: boolean;
    message?: { parts: Part[] };
    direction?: string;
    service?: string;
    message_id?: string;
    option_id?: string;
    is_group?: boolean;
    sender_handle?: { is_me?: boolean; handle: string };
    chat?: {
      id: string;
      is_group?: boolean;
      health_status?: { status: string };
    };
    parts?: Part[];
  };
}
interface Part {
  type: string;
  value: string;
}
export function inbound(e: EventData) {
  const d = e?.data;
  if (
    e?.event_type !== "message.received" ||
    !d ||
    d.is_from_me ||
    d.sender_handle?.is_me ||
    (d.direction && d.direction !== "inbound")
  )
    return;
  const handle = d.message
      ? d.from || d.from_handle?.handle
      : d.sender_handle?.handle,
    chat = d.message ? d.chat_id : d.chat?.id;
  const parts = d.message?.parts ?? d.parts;
  if (!handle || !chat || !Array.isArray(parts)) return;
  const text = parts
    .filter((p) => p?.type === "text" && typeof p.value === "string")
    .map((p) => p.value)
    .join(" ")
    .trim();
  if (text)
    return {
      handle,
      chat,
      text,
      suppress: d.chat?.health_status?.status === "OPTED_OUT",
    };
}
export function optOut(s: string) {
  return (
    /^(STOP|UNSUBSCRIBE|OPTOUT|CANCEL|END|QUIT)$/.test(s.trim()) ||
    /^(opt ?out|stop messaging me|stop texting me|stop sending messages|unsubscribe me|停止|수신거부|إلغاء الاشتراك|退订|取消订阅|别再发了|不要再发了|别发了|停止发送)$/i.test(
      s
        .trim()
        .replace(/[-_\s]+/g, " ")
        .replace(/[.!。！]+$/, ""),
    )
  );
}
async function reply(db: Store, m: Member, p: Parsed) {
  const { lang: l, code, household_id: h } = m,
    k = p.intent;
  switch (k) {
    case "help":
    case "chitchat":
    case "unknown":
      return tr(l, k, { code });
    case "invite":
    case "members": {
      const rows = await db.rows<Member>(
        "SELECT handle FROM members WHERE household_id=? ORDER BY created_at",
        h,
      );
      return tr(l, k, {
        code,
        n: rows.length,
        list: rows
          .map((r) => "…" + r.handle.slice(-4))
          .join(l === "zh" ? "、" : ", "),
      });
    }
    case "join":
      return db.join(m, p.arg);
    case "briefing_on":
    case "briefing_off":
      await db.run(
        "UPDATE households SET briefing=? WHERE id=?",
        +(k === "briefing_on"),
        h,
      );
      return tr(l, k);
    case "takeout":
      return takeout(p, Math.floor(db.now / DAY) + h);
    case "order":
      return order(db.env, await db.shopping(h), l, p.arg);
    case "recipe":
    case "swap":
    case "menu_week":
    case "plan_shop":
      return menu(db, m, k);
    default:
      return k.startsWith("remind_") ? chores(db, m, p) : pantry(db, m, p);
  }
}
export async function deliver(
  db: Store,
  m: Member,
  text: string,
  logText = text,
  media?: string,
) {
  let status = "mock";
  if (db.env.LINQ_API_KEY) {
    const send = async (parts: unknown[]) => {
      try {
        const res = await fetch(
          "https://api.linqapp.com/api/partner/v3/chats/" +
            encodeURIComponent(m.chat_id) +
            "/messages",
          {
            method: "POST",
            signal: AbortSignal.timeout(8000),
            headers: {
              authorization: "Bearer " + db.env.LINQ_API_KEY,
              "content-type": "application/json",
            },
            body: JSON.stringify({ message: { parts } }),
          },
        );
        let result = res.ok ? "sent" : "error:" + res.status;
        if (res.status === 403 && (await res.text()).includes("2024"))
          result = "opted_out";
        return result;
      } catch {
        return "error:network";
      }
    };
    const textPart = { type: "text", value: text };
    status = await send(media ? [textPart, { type: "media", url: media }] : [textPart]);
    // If the file is refused, still send the text with a download link.
    if (media && status.startsWith("error:"))
      status = await send([{ type: "text", value: text + "\n" + media }]);
    if (status === "opted_out")
      await db.run("UPDATE members SET opted_out=1 WHERE handle=?", m.handle);
  }
  await db.log(m, "out", logText, status);
  return status;
}
async function sendShoppingReply(
  db: Store,
  m: Member,
  e: EventData,
  result: ShoppingReply,
  privateReply = false,
) {
  const status = await deliver(
    db,
    m,
    result.text,
    privateReply ? "[private]" : result.text,
  );
  if (status === "sent" && result.menu) await offerPoll(db, m, result.menu, e);
  if (status === "sent") await countLinqSender(db.env, e, m.handle);
  return [result.text];
}
export async function handle(db: Store, e: EventData, id = e.event_id) {
  const info = inbound(e),
    vote = inboundVote(e);
  if (!info && !vote) return [];
  if (
    id &&
    !(await db.run("INSERT INTO events VALUES(?,?) ON CONFLICT(event_id) DO NOTHING", id, db.now))
  )
    return [];
  const group = e.data?.chat?.is_group || e.data?.is_group;
  // A vote or bare number must never enroll a user, change chats or undo STOP.
  if (vote || (info && /^\d+$/.test(info.text))) {
    if (group || info?.suppress) return [];
    const sender = vote ?? info!;
    const selected = await chooseShoppingOption(
      db,
      sender.handle,
      sender.chat,
      vote ?? { number: Number(info!.text) },
    );
    if (!selected) return [];
    if (info) await db.log(selected.m, "in", info.text);
    return sendShoppingReply(db, selected.m, e, selected.reply);
  }
  if (!info) return [];
  const { handle, chat, text, suppress } = info,
    stop = optOut(text);
  // Never route a pasted web pairing code to the model or message history.
  if (/WB[- ]?(?:[A-HJ-NP-Z2-9]{4}[- ]?){3}[A-HJ-NP-Z2-9]{4}/i.test(text))
    return [];
  if (/^(网页登录|关闭网页登录|web login|disable web login)$/i.test(text)) {
    if (group || !webEnabled(db.env)) return [];
    if (suppress) {
      await db.run("UPDATE members SET opted_out=1 WHERE handle=?", handle);
      return [];
    }
    const m = await db
      .stmt(
        "SELECT * FROM members WHERE handle=? AND chat_id=? AND opted_out=0",
        handle,
        chat,
      )
      .first<Member>();
    if (!m) return [];
    const answer = await webCommand(db, handle, chat, text);
    if (!answer) return [];
    await deliver(db, m, answer, "[private]");
    return [answer];
  }
  // Do not replace a member's private delivery chat with a group chat.
  const command = shoppingCommand(text);
  if (group && command) return [];
  // Never log or send a pasted setup link/device key to model inference.
  if (/\/arrive\/setup#|(?:pair1|arr1|shops1|visit1)_[\w-]{43}/.test(text))
    return [];
  const privateReply =
    command?.intent === "arrive" ||
    command?.intent === "enable_arrival" ||
    command?.intent === "manage_stores";
  const { m, created } = await db.member(
    handle,
    chat,
    detect(text),
    stop || suppress,
  );
  await db.log(m, "in", privateReply ? "[private]" : text);
  if (stop || suppress) {
    await db.run("DELETE FROM shopping_choices WHERE handle=?", handle);
    await db.run("DELETE FROM shopping_exports WHERE handle=?", handle);
    if (stop) return [];
  }
  if (text.includes("/export#")) return [];
  // Keep explicit shopping and arrival commands local, even when a model is configured.
  const p: Parsed = command
    ? { ...command, text, items: [] }
    : await interpret(text, db.env);
  // A slow inference must not revert a later member language or carrier opt-out.
  if (p.lang !== m.lang) {
    await db.run(
      "UPDATE members SET lang=? WHERE handle=? AND last_inbound_at=?",
      p.lang,
      handle,
      db.now,
    );
    m.lang = p.lang;
  }
  if (command) {
    if (suppress) return [];
    const result = await startShoppingCommand(db, m, p);
    if (!result) return [];
    // Same rule as below: the requested action comes first, onboarding is a suffix.
    if (created)
      result.text += "\n\n" + tr(m.lang, "welcome", { code: m.code });
    return sendShoppingReply(db, m, e, result, privateReply);
  }
  let answer = await reply(db, m, p);
  if (created && p.intent !== "join") {
    // Onboarding is a suffix, never a substitute for a requested action.
    const welcome = tr(m.lang, "welcome", { code: m.code });
    const greeting =
      p.intent === "help" &&
      /^(?:hi|hello|hey|start|你好|您好|嗨|哈喽|开始|hola|bonjour|hallo|こんにちは|안녕하세요|مرحبا)[!！。.\s]*$/i.test(
        text,
      );
    answer = greeting ? welcome : answer + "\n\n" + welcome;
  }
  if (
    suppress ||
    ((db.env.AI || db.env.NEBIUS_API_KEY || db.env.AG_API_KEY) &&
      (await db
        .stmt("SELECT opted_out FROM members WHERE handle=?", handle)
        .first<number>("opted_out")))
  ) {
    await db.log(m, "out", answer, "suppressed_opted_out");
    return [];
  }
  if ((await deliver(db, m, answer)) === "sent")
    await countLinqSender(db.env, e, m.handle);
  return [answer];
}
export async function tick(db: Store) {
  const { now, env } = db,
    date = local(now),
    day = date.toISODate();
  // Enforce expiry on every read. Prune once an hour even without new menus.
  if (Math.floor(now / 60) % 60 === 0)
    await db.batch([
      db.stmt("DELETE FROM shopping_choices WHERE expires_at<=?", now),
      db.stmt("DELETE FROM shopping_trips WHERE expires_at<=?", now),
      db.stmt("DELETE FROM arrival_access WHERE expires_at<=?", now),
      db.stmt("DELETE FROM store_admin WHERE expires_at<=?", now),
      db.stmt("DELETE FROM store_devices WHERE expires_at<=?", now),
      db.stmt(
        "UPDATE store_devices SET leave_until=0 WHERE leave_until>0 AND leave_until<=?",
        now,
      ),
      db.stmt(
        "UPDATE store_devices SET notify_after=0 WHERE notify_after>0 AND notify_after<=?",
        now,
      ),
      db.stmt(
        "UPDATE arrival_access SET notify_after=0 WHERE notify_after>0 AND notify_after<=?",
        now,
      ),
    ]);
  const recipients = (h: number) =>
    db.rows<Member>(
      "SELECT * FROM members WHERE household_id=? AND opted_out=0 AND chat_id IS NOT NULL AND last_inbound_at>=?",
      h,
      now - 7 * DAY,
    );
  for (const c of await db.rows<Chore>(
    "SELECT * FROM chores WHERE active=1 AND next_due<=? ORDER BY next_due LIMIT 8",
    now,
  )) {
    const r: Rule = JSON.parse(c.rule);
    let nags = 0,
      due = next(r, now);
    if (r.kind === "interval" || r.kind === "once") {
      nags = c.pending ? c.nags + 1 : 0;
      if (nags < 2) due = now + DAY;
      else nags = 0;
    }
    if (
      !(await db.run(
        "UPDATE chores SET next_due=?,active=?,last_sent=?,pending=1,nags=? WHERE id=? AND next_due=? AND active=1",
        due,
        +!!due,
        now,
        nags,
        c.id,
        c.next_due,
      ))
    )
      continue;
    for (const m of await recipients(c.household_id))
      await deliver(
        db,
        m,
        tr(m.lang || "en", "remind_fire", { title: titleFor(c, m.lang) }),
      );
  }
  const hour = Number(env.BRIEFING_HOUR ?? 8);
  if (date.hour < hour || date.hour >= hour + Number(env.BRIEFING_WINDOW ?? 4))
    return;
  const households = await db.rows<{ id: number }>(
    "SELECT DISTINCT h.id FROM households h JOIN members m ON m.household_id=h.id WHERE h.briefing=1 AND h.last_briefing_day IS DISTINCT FROM ? AND m.opted_out=0 AND m.chat_id IS NOT NULL AND m.last_inbound_at>=? LIMIT 2",
    day,
    now - 7 * DAY,
  );
  for (const { id } of households) {
    if (
      !(await db.run(
        "UPDATE households SET last_briefing_day=? WHERE id=? AND briefing=1 AND last_briefing_day IS DISTINCT FROM ?",
        day,
        id,
        day,
      ))
    )
      continue;
    // Share one briefing per language within a family, including cart creation.
    const cache = new Map<string, string>();
    for (const m of await recipients(id)) {
      const lang = m.lang || "en";
      const text = cache.get(lang) ?? (await menu(db, { ...m, lang }, "brief"));
      cache.set(lang, text);
      if (text) await deliver(db, m, text);
    }
  }
}
