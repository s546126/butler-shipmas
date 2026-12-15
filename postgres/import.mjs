// Offline, operator-supplied SQLite snapshot only. No D1 API or remote reads.
import { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import { pathToFileURL } from "node:url";

const durable = [
  "households",
  "members",
  "items",
  "shopping",
  "events",
  "inv_log",
  "chores",
  "menus",
  "week_plans",
  "messages",
  "favorite_stores",
  "family_purchases",
];
const fresh = [
  "shopping_choices",
  "shopping_exports",
  "shopping_trips",
  "arrival_access",
  "store_admin",
  "store_devices",
  "web_flows",
  "web_sessions",
  "web_codes",
  "web_links",
];
const identities = new Map([
  ["households", "id"],
  ["shopping", "rowid"],
  ["inv_log", "id"],
  ["chores", "id"],
  ["messages", "id"],
]);

export async function importSnapshot(path, url, commit = false) {
  if (!url || !path)
    throw Error(
      "Specify an offline snapshot and a dedicated PostgreSQL target",
    );
  const source = new DatabaseSync(path, { readOnly: true });
  const pg = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
  });
  const counts = {};
  const tables = [...durable, ...fresh];
  try {
    source.exec("BEGIN");
    const available = new Set(
      source
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((r) => r.name),
    );
    if (!available.has("shopping_trips"))
      throw Error("Snapshot must include migration 0004");
    for (const name of available) {
      if (
        !tables.includes(name) &&
        !name.startsWith("sqlite_") &&
        !name.startsWith("_cf_") &&
        name !== "d1_migrations"
      )
        throw Error("Unexpected snapshot table");
    }
    await pg.connect();
    await pg.query("BEGIN");
    await pg.query("SET LOCAL lock_timeout='3s'");
    await pg.query("SET LOCAL search_path=public,pg_catalog");
    const target = (await pg.query("SELECT current_database() AS name")).rows[0]
      .name;
    if (!/^butler(?:_[a-z0-9_]+)?$/.test(target))
      throw Error("Not a Butler database");
    await pg.query(
      "LOCK TABLE " + tables.join(",") + " IN ACCESS EXCLUSIVE MODE",
    );
    for (const table of tables) {
      if ((await pg.query("SELECT 1 FROM " + table + " LIMIT 1")).rows.length)
        throw Error("Target must be empty");
    }
    for (const table of durable) {
      if (!available.has(table)) {
        if (table === "favorite_stores" || table === "family_purchases")
          continue;
        throw Error("Missing required table");
      }
      const columns = (
        await pg.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
          [table],
        )
      ).rows.map((r) => r.column_name);
      const from = source
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((r) => r.name);
      if (table === "shopping") from.push("rowid");
      if (
        !columns.length ||
        columns.length !== from.length ||
        !columns.every((c) => /^[a-z_]+$/.test(c) && from.includes(c))
      )
        throw Error("Incompatible schema");
      const names = columns.map((c) => '"' + c + '"').join(",");
      const insert =
        "INSERT INTO " +
        table +
        " (" +
        names +
        ") VALUES (" +
        columns.map((_, i) => "$" + (i + 1)).join(",") +
        ")";
      let n = 0;
      for (const row of source
        .prepare("SELECT " + names + " FROM " + table)
        .iterate()) {
        await pg.query(
          insert,
          columns.map((c) => row[c]),
        );
        n++;
      }
      const identity = identities.get(table);
      if (identity) {
        const next = Number(
          (
            await pg.query(
              "SELECT COALESCE(MAX(" +
                identity +
                "),0)+1 AS next FROM " +
                table,
            )
          ).rows[0].next,
        );
        if (!Number.isSafeInteger(next) || next < 1)
          throw Error("Invalid identity");
        // Unlike setval, RESTART is transactional, including the rehearsal.
        await pg.query(
          "ALTER TABLE " +
            table +
            " ALTER COLUMN " +
            identity +
            " RESTART WITH " +
            next,
        );
      }
      if (
        Number(
          (await pg.query("SELECT count(*) FROM " + table)).rows[0].count,
        ) !== n
      )
        throw Error("Row count mismatch");
      counts[table] = n;
    }
    await pg.query(commit ? "COMMIT" : "ROLLBACK");
    return counts;
  } catch (error) {
    await pg.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    source.close();
    await pg.end();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [snapshot, flag, ...more] = process.argv.slice(2);
  if (!snapshot || (flag && flag !== "--apply") || more.length)
    throw Error("Usage: node postgres/import.mjs snapshot.sqlite [--apply]");
  const apply = flag === "--apply";
  try {
    console.log(
      apply ? "Committed" : "Rolled back rehearsal",
      await importSnapshot(snapshot, process.env.BUTLER_PG_IMPORT_URL, apply),
    );
  } catch (e) {
    const reason =
      /^(?:Specify |Snapshot must |Unexpected snapshot|Not a Butler|Target must |Missing required|Incompatible schema|Invalid identity|Row count mismatch)/.test(
        e.message,
      )
        ? e.message
        : "Check database access and schema";
    console.error(
      "Import failed.",
      reason,
      /^[0-9A-Z]{5}$/.test(e.code) ? e.code : "",
    );
    process.exitCode = 1;
  }
}
