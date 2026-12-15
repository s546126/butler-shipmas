import { Client } from "pg";
import type { Database, Result, Statement } from "./database";

class Query implements Statement {
  constructor(
    readonly owner: Postgres,
    readonly text: string,
    readonly values: unknown[],
  ) {}
  async all<T = Record<string, unknown>>() {
    return this.owner.execute(this) as Promise<Result<T>>;
  }
  run() {
    return this.owner.execute(this);
  }
  async first<T = Record<string, unknown>>(column?: string) {
    const {
      results: [row],
    } = await this.run();
    return ((row && column ? row[column] : row) as T) ?? null;
  }
}

async function query(client: Client, stmt: Query): Promise<Result> {
  const res = await client.query(stmt.text, stmt.values);
  return { results: res.rows, meta: { changes: res.rowCount ?? 0 } };
}

// One lazy connection per Worker invocation. Hyperdrive manages pooling
// between requests. Never interleave a parallel read with an open batch.
export class Postgres implements Database {
  readonly dialect = "postgres";
  private client?: Client;
  private tail = Promise.resolve();
  constructor(private readonly url: string) {
    if (!url) throw new Error("Missing PostgreSQL binding");
  }
  prepare(sql: string) {
    // Application SQL uses ? for parameters. Quoted text is not a parameter.
    let n = 0;
    const text = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, (part) =>
      part === "?" ? "$" + ++n : part,
    );
    return {
      bind: (...args: unknown[]) => {
        if (n !== args.length) throw new Error("SQL parameter count mismatch");
        return new Query(this, text, args);
      },
    };
  }
  private schedule<T>(fn: (c: Client) => Promise<T>) {
    const result = this.tail.then(async () => {
      if (!this.client) {
        this.client = new Client({
          connectionString: this.url,
          connectionTimeoutMillis: 5000,
          query_timeout: 10000,
        });
        this.client.on("error", () => {
          /* avoid leaking connection metadata */
        });
        await this.client.connect();
      }
      return fn(this.client);
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  execute(stmt: Query) {
    return this.schedule((c) => query(c, stmt));
  }
  batch(stmts: Statement[]) {
    return this.schedule(async (client) => {
      // Retry only database operations that PostgreSQL has aborted. External
      // effects (messages, AI calls, etc.) never run in this loop.
      for (let attempt = 0; ; attempt++) {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        try {
          const results: Result[] = [];
          for (const stmt of stmts) {
            if (!(stmt instanceof Query) || stmt.owner !== this)
              throw new Error("Mismatched database");
            results.push(await query(client, stmt));
          }
          await client.query("COMMIT");
          return results;
        } catch (e) {
          await client.query("ROLLBACK");
          const code = (e as { code?: string }).code;
          if (attempt >= 3 || (code !== "40001" && code !== "40P01")) throw e;
        }
      }
    });
  }
  async close() {
    await this.tail;
    await this.client?.end();
  }
}
