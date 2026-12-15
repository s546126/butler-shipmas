import { it, expect } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { workerScenario } from "./worker-scenario";
import { Postgres } from "../src/postgres";
import { digest, newToken } from "../src/private-links";

// The dedicated runner creates this port on loopback for a throwaway database.
// Never read DATABASE_URL, a Hyperdrive secret or a production fixture.
const port = process.env.BUTLER_TEST_PG_PORT;
it.runIf(port)(
  "workerd + PostgreSQL: signed family flows, revocation, races and rollback",
  async () => {
    if (!/^\d{1,5}$/.test(port!)) throw Error("Local test port required");
    const url =
      "postgresql://butler_test:local-test-only@127.0.0.1:" +
      port +
      "/butler_test";
    const key = randomBytes(32);
    const dir = mkdtempSync(join(tmpdir(), "butler-pg-"));
    const client = new Client({ connectionString: url });
    const db = new Postgres(url);
    let mf: Miniflare | undefined;
    try {
      await client.connect();
      expect(
        (
          await client.query(
            "SELECT current_database() AS db,current_user AS role",
          )
        ).rows[0],
      ).toEqual({ db: "butler_test", role: "butler_test" });
      execFileSync(
        "node_modules/.bin/wrangler",
        [
          "deploy",
          "--dry-run",
          "--config",
          "wrangler.opc.jsonc",
          "--outdir",
          dir,
        ],
        {
          env: {
            ...process.env,
            WRANGLER_SEND_METRICS: "false",
            WRANGLER_HIDE_BANNER: "true",
            CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url,
          },
        },
      );
      const origin = "https://example.org";
      mf = new Miniflare(
        convertV4MiniflareOptions({
          workers: [
            {
              name: "butler-pg-test",
              modules: true,
              script: readFileSync(join(dir, "opc.js"), "utf8"),
              compatibilityDate: "2026-12-01",
              compatibilityFlags: ["nodejs_compat"],
              hyperdrives: { HYPERDRIVE: url },
              bindings: {
                MOCK: "true",
                EXPORT_ORIGIN: origin,
                LINQ_WEBHOOK_SECRET: "whsec_" + key.toString("base64"),
                WEB_ORIGIN: origin,
                GOOGLE_CLIENT_ID: "fixture",
                GOOGLE_CLIENT_SECRET: "fixture",
              },
            },
          ],
        }),
      );
      const read = async (sql: string, ...args: unknown[]) =>
        (await client.query(sql, args)).rows;
      const { post, jsonPost } = await workerScenario(
        mf,
        key,
        async (sql, col) => {
          const v = (await read(sql))[0][col];
          return col === "n" ? Number(v) : v;
        },
      );
      expect(
        (await jsonPost("/webhook", { event_type: "message.received" })).status,
      ).toBe(401);
      await post("买了12个鸡蛋", crypto.randomUUID(), "other");
      await post("bought 6 eggs", crypto.randomUUID(), "other");
      const family = (
        await read("SELECT household_id FROM members WHERE handle='other'")
      )[0].household_id;
      expect(
        await read(
          "SELECT qty FROM items WHERE key='egg' AND household_id=$1",
          family,
        ),
      ).toEqual([{ qty: 18 }]);
      const lots = await read(
        "SELECT id,quantity,buyer,shop,best_before FROM family_purchases WHERE household_id=$1",
        family,
      );
      expect(lots).toHaveLength(2);
      for (const lot of lots)
        expect(lot).toMatchObject({ buyer: "", shop: "", best_before: "" });
      expect(lots[0].id).not.toBe(lots[1].id);
      expect(await post("I’m at TJs", crypto.randomUUID(), "other")).toMatch(
        /No unbought/,
      );
      await post("need milk");
      const repeated = crypto.randomUUID();
      const replies = await Promise.all([
        post("bought 2 eggs", repeated),
        post("bought 2 eggs", repeated),
      ]);
      expect(replies.filter(Boolean)).toHaveLength(1);
      const code = (await post("web login")).split("\n")[1];
      const sessions = [newToken(), newToken()];
      for (const [i, s] of sessions.entries())
        await client.query("INSERT INTO web_sessions VALUES($1,$2,$3,$4)", [
          await digest(s),
          "subject" + i,
          i ? "apple" : "google",
          Date.now() / 1000 + 120,
        ]);
      const auth = await Promise.all(
        sessions.map((s) =>
          mf!.dispatchFetch(origin + "/auth/link", {
            method: "POST",
            headers: {
              origin,
              cookie: "__Host-butler=" + s,
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ code }).toString(),
            redirect: "manual",
          }),
        ),
      );
      expect(auth.map((x) => x.status)).toEqual([303, 303]);
      const valid = auth.map(
        (x) => !x.headers.get("location")!.includes("error"),
      );
      expect(valid.filter(Boolean)).toHaveLength(1);
      expect(await read("SELECT * FROM web_codes")).toHaveLength(0);
      const app = async (view: string) =>
        (
          await mf!.dispatchFetch(origin + "/app?lang=en&view=" + view, {
            headers: {
              cookie: "__Host-butler=" + sessions[valid.indexOf(true)],
            },
          })
        ).text();
      expect(await app("shopping")).toContain("milk");
      const history = await app("purchases");
      for (const lot of lots) expect(history).not.toContain(lot.id);
      await post("STOP");
      expect(await read("SELECT * FROM web_links")).toHaveLength(0);
      expect(
        await read(
          "SELECT * FROM web_sessions WHERE digest=$1",
          await digest(sessions[valid.indexOf(true)]),
        ),
      ).toHaveLength(0);
      await expect(
        db.batch([
          db.prepare("INSERT INTO events VALUES(?,?)").bind("rollback", 1),
          db.prepare("INSERT INTO events VALUES(?,?)").bind("rollback", 2),
        ]),
      ).rejects.toMatchObject({ code: "23505" });
      expect(
        await read("SELECT * FROM events WHERE event_id='rollback'"),
      ).toHaveLength(0);
    } finally {
      await mf?.dispose();
      await db.close();
      await client.end();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);
