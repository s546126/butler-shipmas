// Only called by the local Docker runner against a separate, empty fixture.
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import { importSnapshot } from "./import.mjs";
const port = process.env.BUTLER_TEST_PG_PORT;
assert.match(port, /^\d{1,5}$/);
const url =
  "postgresql://postgres:local-test-only@127.0.0.1:" +
  port +
  "/butler_import_test";
const folder = mkdtempSync(join(tmpdir(), "butler-db-test-"));
const file = join(folder, "fixture.sqlite");
const pg = new Client({ connectionString: url });
try {
  const local = new DatabaseSync(file);
  for (const name of [
    "0001_initial",
    "0002_scheduling",
    "0003_shopping_export",
    "0004_store_trips",
    "0005_favorite_stores",
    "0006_web_login",
    "0007_family_purchases",
  ])
    local.exec(readFileSync("migrations/" + name + ".sql", "utf8"));
  local.exec(`INSERT INTO households(id,code,created_at) VALUES(12,'ABC234',1);
 INSERT INTO members(handle,household_id,lang,created_at) VALUES('fixture',12,'zh',1);
 INSERT INTO shopping(household_id,key,name,added_at,store) VALUES(12,'tea','Tea',2,'Market');
 INSERT INTO items(household_id,key,name,qty,updated_at) VALUES(12,'egg','鸡蛋',18,3);
 INSERT INTO family_purchases(id,household_id,reporter_key,item,quantity,shop,logged_day,best_before,recorded_at,source)
 VALUES('a',12,'fixture','鸡蛋','12个','Market','2026-12-01','2026-12-18',1,'entry'),
       ('b',12,'fixture','鸡蛋','6个','Grocery','2026-12-02','2026-12-25',2,'entry');
 INSERT INTO web_sessions VALUES('expire','fake','fixture',42);`);
  const id = local.prepare("SELECT export_id FROM shopping").get().export_id;
  local.close();
  await pg.connect();
  const rows = async (sql) => (await pg.query(sql)).rows;
  assert.equal((await importSnapshot(file, url)).family_purchases, 2);
  assert.equal((await rows("SELECT * FROM households")).length, 0);
  await importSnapshot(file, url, true);
  assert.deepEqual(await rows("SELECT qty FROM items"), [{ qty: 18 }]);
  assert.deepEqual(
    await rows(
      "SELECT shop,quantity,best_before FROM family_purchases ORDER BY id",
    ),
    [
      { shop: "Market", quantity: "12个", best_before: "2026-12-18" },
      { shop: "Grocery", quantity: "6个", best_before: "2026-12-25" },
    ],
  );
  assert.equal(
    (await rows("SELECT export_id FROM shopping WHERE store='MARKET'"))[0]
      .export_id,
    id,
  );
  assert.equal((await rows("SELECT * FROM web_sessions")).length, 0);
  assert.equal(
    (
      await rows(
        "INSERT INTO households(code,created_at) VALUES('DEF234',4) RETURNING id",
      )
    )[0].id,
    13,
  );
  await assert.rejects(importSnapshot(file, url, true), /Target must be empty/);
  console.log(
    "PASS: offline snapshot rehearsal, batches, IDs, rollback, empty-target guard",
  );
} finally {
  await pg.end();
  rmSync(folder, { recursive: true, force: true });
}
