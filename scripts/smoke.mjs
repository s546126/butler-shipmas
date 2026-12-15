// Online, signed end-to-end check. Random non-phone identity; carrier opt-out
// suppresses delivery. Inspect only the synthetic household and remove it.
import examples from "../tests/utterances.json" with { type: "json" };
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const secret = parseEnv(
  readFileSync(new URL("../../.env", import.meta.url), "utf8"),
).LINQ_WEBHOOK_SECRET;
if (!secret) throw Error("Missing webhook signing secret");
const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
const id = "butler-smoke-" + randomUUID();
function d1(sql) {
  const r = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--remote", "--json", "--command", sql],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw Error("Remote D1 verification failed");
  return JSON.parse(r.stdout)[0].results;
}
const household =
  "SELECT m.household_id FROM members m JOIN households h ON h.id=m.household_id WHERE m.created_at=h.created_at AND (SELECT count(*) FROM members x WHERE x.household_id=h.id)=1 AND m.handle='" +
  id +
  "' AND chat_id='" +
  id +
  "' AND opted_out=1";
const cases = [
  ["酸菜包一包", "酸菜包 +1包"],
  ["哪些要买", "采购清单是空的"],
  ["采购清单", "采购清单是空的"],
  ["家里还有什么", "酸菜包 1包"],
  ["还缺什么", "采购清单是空的"],
  ["要买什么", "采购清单是空的"],
  ["what do I need", "Shopping list is empty"],
  ["没太听懂", "？"],
];
const eventIds = cases.map(() => randomUUID());
try {
  for (const [i, [text, expected]] of cases.entries()) {
    const event_id = eventIds[i],
      ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      event_type: "message.received",
      event_id,
      data: {
        direction: "inbound",
        sender_handle: { handle: id, is_me: false },
        chat: { id, health_status: { status: "OPTED_OUT" } },
        parts: [{ type: "text", value: text }],
      },
    });
    const sig = createHmac("sha256", key)
      .update(event_id + "." + ts + "." + body)
      .digest("base64");
    const r = await fetch("https://butler.vvtao.app/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": event_id,
        "webhook-timestamp": ts,
        "webhook-signature": "v1," + sig,
      },
      body,
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-butler-runtime"), "worker");
    let row;
    for (let poll = 0; poll < 12; poll++) {
      await wait(500);
      row = d1(
        "SELECT status,text FROM messages WHERE handle='" +
          id +
          "' AND chat_id='" +
          id +
          "' AND direction='out' ORDER BY id LIMIT 1 OFFSET " +
          i,
      )[0];
      if (row) break;
    }
    assert.equal(row?.status, "suppressed_opted_out");
    const answer = row.text.split("\n\n")[0];
    if (i === 0) {
      const first = examples.find((c) => c.text === text).firstTurn;
      assert.ok(answer.startsWith(first.prefix));
      assert.ok(row.text.split("\n\n")[1]?.includes(first.welcome));
      assert.equal(d1(household).length, 1);
      console.log("Fresh isolated household: action before welcome");
    }
    console.log(text, "→", r.status, answer);
    assert.ok(answer.includes(expected));
    const scenario = examples.find((c) => c.text === text)?.conversation;
    if (scenario)
      for (const fragment of scenario.replyIncludes)
        assert.ok(answer.includes(fragment));
    if (text === "没太听懂") assert.doesNotMatch(answer, /[a-z]|没太听懂/i);
  }
  const stats = d1(
    "SELECT (SELECT count(*) FROM shopping WHERE household_id IN (" +
      household +
      ")) AS shopping, (SELECT count(*) FROM items WHERE household_id IN (" +
      household +
      ") AND name='酸菜包' AND qty=1 AND unit='pack') AS correct_stock, (SELECT count(*) FROM messages WHERE handle='" +
      id +
      "' AND status='sent') AS sent",
  )[0];
  console.log(stats);
  assert.deepEqual(stats, { shopping: 0, correct_stock: 1, sent: 0 });
} finally {
  const hid = d1(household)[0]?.household_id;
  if (Number.isSafeInteger(hid) && hid > 0) {
    const where =
      " WHERE household_id=" + hid + " AND household_id IN (" + household + ")";
    const sql = [
      "DELETE FROM shopping" + where + " AND added_by='" + id + "'",
      "DELETE FROM items" + where + " AND updated_by='" + id + "'",
      "DELETE FROM inv_log" + where + " AND [by]='" + id + "'",
    ];
    sql.push(
      "DELETE FROM messages WHERE handle='" + id + "' AND chat_id='" + id + "'",
      "DELETE FROM events WHERE event_id IN (" +
        eventIds.map((e) => "'" + e + "'").join(",") +
        ")",
      "DELETE FROM members WHERE handle='" +
        id +
        "' AND chat_id='" +
        id +
        "' AND opted_out=1",
      "DELETE FROM households WHERE id=" +
        hid +
        " AND NOT EXISTS (SELECT 1 FROM members WHERE household_id=" +
        hid +
        ")",
    );
    d1(sql.join(";"));
    assert.equal(
      d1("SELECT count(*) AS n FROM households WHERE id=" + hid)[0].n,
      0,
    );
    console.log("Removed synthetic household");
  }
}
