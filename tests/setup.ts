import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { Store } from "../src/core";
import { handle } from "../src/service";
import { DateTime } from "luxon";
export const local = (s: string) =>
  DateTime.fromSQL(s, { zone: "America/Los_Angeles" }).toSeconds();
export function fixture(v1 = false) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations/0001_initial.sql", "utf8"));
  if (v1)
    sql.exec(
      "INSERT INTO households VALUES(1,'ABC234',0);INSERT INTO members VALUES('a',1,'zh','chat',0,0);INSERT INTO items VALUES(1,'egg','鸡蛋',12,NULL,'a',0)",
    );
  sql.exec(readFileSync("migrations/0002_scheduling.sql", "utf8"));
  if (v1)
    sql.exec("INSERT INTO shopping VALUES(1,'rice','大米',2,'bag','a',0)");
  sql.exec(readFileSync("migrations/0003_shopping_export.sql", "utf8"));
  sql.exec(readFileSync("migrations/0004_store_trips.sql", "utf8"));
  sql.exec(readFileSync("migrations/0005_favorite_stores.sql", "utf8"));
  sql.exec(readFileSync("migrations/0006_web_login.sql", "utf8"));
  sql.exec(readFileSync("migrations/0007_family_purchases.sql", "utf8"));
  class Statement {
    args: any[] = [];
    constructor(public query: string) {}
    bind(...args: any[]) {
      this.args = args;
      return this;
    }
    all() {
      const results = sql.prepare(this.query).all(...this.args);
      return {
        results,
        meta: sql.prepare("SELECT changes() AS changes").get(),
      };
    }
    run() {
      return this.all();
    }
    first(col?: string) {
      const r = this.all().results[0];
      return col ? r?.[col] : r;
    }
  }
  const env: any = {
    DB: {
      prepare: (s: string) => new Statement(s),
      batch: (a: Statement[]) => a.map((s) => s.all()),
    },
    ASSETS: {
      fetch: (url: URL) => new Response(readFileSync("public" + url.pathname)),
    },
  };
  const db = new Store(env, local("2026-12-12 18:00"));
  function event(text: string, who = "a") {
    return {
      event_type: "message.received",
      event_id: crypto.randomUUID(),
      data: {
        sender_handle: { handle: who },
        chat: { id: "chat-" + who },
        parts: [{ type: "text", value: text }],
      },
    };
  }
  const say = async (text: string, who = "a") =>
    (await handle(db, event(text, who)))[0];
  const rows = (s: string) => sql.prepare(s).all() as any[];
  const first = (table: string) => rows("SELECT * FROM " + table)[0];
  const time = (s: string) => Object.assign(db, { now: local(s) });
  const sent = () =>
    rows("SELECT * FROM messages WHERE direction='out' ORDER BY id DESC");
  return { env, db, say, event, rows, first, time, sent, sql };
}
