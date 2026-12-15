import data from "./catalog.json";
import messages from "./messages.json";
import patterns from "./patterns.json";
import rules from "./rules.json";
import { translated, type Lang } from "./locale";
export type { Lang } from "./locale";
export interface Env {
  DB: import("./database").Database;
  AI?: Ai;
  NEBIUS_API_KEY?: string;
  AG_API_KEY?: string;
  AG_BASE_URL?: string;
  ASSETS: Fetcher;
  LINQ_WEBHOOK_SECRET?: string;
  LINQ_API_KEY?: string;
  MS_INGEST_KEY?: string;
  LINQ_EXPORT_POLLS?: string;
  EXPORT_ORIGIN?: string;
  WEB_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  MOCK?: string;
  CRON_ENABLED?: string;
  BRIEFING_HOUR?: string;
  BRIEFING_WINDOW?: string;
  INSTACART_API_KEY?: string;
  INSTACART_ENV?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}
export interface Item {
  key: string;
  name: string;
  qty: number | null;
  unit: string | null;
  bought_at?: number | null;
}
export interface Member {
  handle: string;
  chat_id: string;
  household_id: number;
  lang: Lang;
  opted_out: number;
  code: string;
}
export interface Chore {
  id: number;
  household_id: number;
  title: string;
  rule: string;
  next_due: number;
  pending: number;
  nags: number;
  last_sent: number;
}
export const DAY = 86400;
export const rx = Object.fromEntries(
  Object.entries(patterns).map(([k, v]) => [k, new RegExp(v, "i")]),
) as Record<keyof typeof patterns, RegExp>;
export function num(s: string) {
  s = s.trim().toLowerCase();
  const digits: Record<string, number> = rules.numbers;
  if (s.includes("十")) {
    const [a, b] = s.split("十");
    return (a ? digits[a] : 1) * 10 + (b ? digits[b] : 0);
  }
  return digits[s] ?? Number(s);
}
export function field<T>(obj: object, k: string): T | undefined {
  return Object.hasOwn(obj, k) ? (obj as Record<string, T>)[k] : undefined;
}
export function name(key: string, l: Lang, fallback = key) {
  return (
    translated(l, "names", key) ??
    field<string[]>(data.names, key)?.[l === "zh" ? 0 : 1] ??
    fallback
  );
}
export function qty(i: Item, l: Lang) {
  return i.qty == null
    ? ""
    : String(i.qty) +
        (i.unit
          ? (l === "zh" ? "" : " ") +
            (translated(l, "units", i.unit) ??
              field<string[]>(data.labels, i.unit)?.[l === "zh" ? 0 : 1] ??
              i.unit)
          : "");
}
export function label(i: Item, l: Lang) {
  return (name(i.key, l, i.name) + " " + qty(i, l)).trim();
}
export function tr(
  l: Lang,
  k: keyof typeof messages,
  args: Record<string, string | number> = {},
) {
  return messages[k][l].replace(/\{(\w+)\}/g, (_, key) =>
    key === "s" ? (args.n === 1 ? "" : "s") : String(args[key] ?? ""),
  );
}
export class Store {
  constructor(
    readonly env: Env,
    readonly now = Date.now() / 1000,
  ) {}
  stmt(sql: string, ...args: unknown[]) {
    return this.env.DB.prepare(sql).bind(...args);
  }
  async rows<T>(sql: string, ...args: unknown[]) {
    return (await this.stmt(sql, ...args).all<T>()).results;
  }
  async run(sql: string, ...args: unknown[]) {
    return (await this.stmt(sql, ...args).run()).meta.changes;
  }
  batch(stmts: import("./database").Statement[]) {
    return this.env.DB.batch(stmts);
  }
  log(m: Member, d: string, text: string, status: string | null = null) {
    return this.run(
      "INSERT INTO messages(handle,chat_id,direction,text,status,created_at) VALUES(?,?,?,?,?,?)",
      m.handle,
      m.chat_id,
      d,
      text.replace(/(\/export#)[A-Za-z0-9_-]+/g, "$1[redacted]"),
      status,
      this.now,
    );
  }
  async member(handle: string, chat: string, l: Lang, opt: boolean) {
    const code = Array.from(
      crypto.getRandomValues(new Uint8Array(6)),
      (n) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[n % 32],
    ).join("");
    const [created, , result] = await this.batch([
      this.stmt(
        "INSERT INTO households(code,created_at) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM members WHERE handle=?)",
        code,
        this.now,
        handle,
      ),
      this.stmt(
        "INSERT INTO members(handle,household_id,chat_id,lang,created_at,last_inbound_at,opted_out) VALUES (?,coalesce((SELECT household_id FROM members WHERE handle=?),(SELECT id FROM households WHERE code=?)),?,?,?,?,?) ON CONFLICT(handle) DO UPDATE SET lang=excluded.lang,chat_id=excluded.chat_id,last_inbound_at=excluded.last_inbound_at,opted_out=excluded.opted_out",
        handle,
        handle,
        code,
        chat,
        l,
        this.now,
        this.now,
        +opt,
      ),
      this.stmt(
        "SELECT m.*,h.code FROM members m JOIN households h ON h.id=m.household_id WHERE m.handle=?",
        handle,
      ),
    ]);
    return {
      m: result.results[0] as unknown as Member,
      created: !!created.meta.changes,
    };
  }
  async join(m: Member, code: string) {
    const old = m.household_id,
      target = await this.stmt(
        "SELECT id FROM households WHERE code=?",
        code,
      ).first<number>("id");
    if (!target) return tr(m.lang, "join_bad", { code });
    if (old === target) return tr(m.lang, "join_same", { code });
    const empty = " AND NOT EXISTS(SELECT 1 FROM members WHERE household_id=?)";
    const changes = [
      this.stmt(
        "UPDATE members SET household_id=? WHERE handle=? AND household_id=?",
        target,
        m.handle,
        old,
      ),
    ];
    for (const table of ["items", "shopping", "inv_log", "chores"]) {
      changes.push(
        this.stmt(
          `UPDATE ${table} SET household_id=? WHERE household_id=?` +
            empty +
            (table === "items" || table === "shopping"
              ? ` AND NOT EXISTS(SELECT 1 FROM ${table} dest WHERE dest.household_id=? AND dest.key=${table}.key)`
              : ""),
          target,
          old,
          old,
          ...(table === "items" || table === "shopping" ? [target] : []),
        ),
      );
      if (table === "items" || table === "shopping")
        changes.push(
          this.stmt(
            "DELETE FROM " + table + " WHERE household_id=?" + empty,
            old,
            old,
          ),
        );
    }
    await this.batch(changes);
    return tr(m.lang, "join_ok", {
      code,
      n:
        (await this.stmt(
          "SELECT CAST(count(*) AS INTEGER) AS n FROM members WHERE household_id=?",
          target,
        ).first<number>("n")) ?? 0,
    });
  }
  shopping(h: number) {
    return this.rows<Item>(
      "SELECT * FROM shopping WHERE household_id=? ORDER BY added_at,rowid",
      h,
    );
  }
  add(m: Member, i: Item) {
    return this.stmt(
      "INSERT INTO shopping(household_id,key,name,qty,unit,added_by,added_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(household_id,key) DO UPDATE SET qty=coalesce(excluded.qty,shopping.qty),unit=coalesce(excluded.unit,shopping.unit)",
      m.household_id,
      i.key,
      i.name,
      i.qty,
      i.unit,
      m.handle,
      this.now,
    );
  }
}
