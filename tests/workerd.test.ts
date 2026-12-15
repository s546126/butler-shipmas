import { workerScenario } from "./worker-scenario";
import { it, expect } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

it("workerd + D1: signed inbound, deduplication, menu and reminders", async () => {
  const key = randomBytes(32);
  const bundle = await build({
    entryPoints: ["src/index.ts"],
    bundle: true,
    format: "esm",
    write: false,
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "butler",
          modules: true,
          script: bundle.outputFiles[0].text,
          compatibilityDate: "2026-12-01",
          d1Databases: ["DB"],
          bindings: {
            MOCK: "true",
            EXPORT_ORIGIN: "https://example.org",
            LINQ_WEBHOOK_SECRET: "whsec_" + key.toString("base64"),
          },
        },
      ],
    }),
  );
  try {
    const db = await mf.getD1Database("DB");
    for (const file of [
      "0001_initial",
      "0002_scheduling",
      "0003_shopping_export",
      "0004_store_trips",
      "0005_favorite_stores",
      "0006_web_login",
      "0007_family_purchases",
    ]) {
      const sql = readFileSync("migrations/" + file + ".sql", "utf8")
        .replace(/--.*/g, "")
        .split(/;(?!\s*END;)/i)
        .map((s) => s.trim())
        .filter(Boolean);
      await db.batch(sql.map((s) => db.prepare(s)));
    }
    await workerScenario(mf, key, (sql, col) => db.prepare(sql).first(col));
  } finally {
    await mf.dispose();
  }
}, 15000);
