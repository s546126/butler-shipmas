import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createHmac, randomUUID } from "node:crypto";
const secret = parseEnv(
  readFileSync(new URL("../../.env", import.meta.url), "utf8"),
).LINQ_WEBHOOK_SECRET;
if (!secret) throw Error("Missing webhook secret");
const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
import cases from "../tests/utterances.json" with { type: "json" };
if (process.env.BUTLER_LIVE_EVAL !== "1")
  throw Error("Set BUTLER_LIVE_EVAL=1 to evaluate the deployed chain");
const counts = {},
  errors = [],
  queue = cases.map((_, i) => i);
let correct = 0,
  language = 0,
  done = 0;
function row(name) {
  return (counts[name] ??= {
    attempts: 0,
    failures: 0,
    rawCorrect: 0,
    selected: 0,
    correct: 0,
  });
}
async function next() {
  while (queue.length) {
    const sample = queue.shift();
    const { expected, mock, text } = cases[sample];
    const id = randomUUID(),
      ts = String(Math.floor(Date.now() / 1000)),
      body = JSON.stringify({
        event_type: "butler.evaluate",
        event_id: id,
        sample,
      });
    const sig = createHmac("sha256", key)
      .update(id + "." + ts + "." + body)
      .digest("base64");
    const res = await fetch("https://butler.vvtao.app/webhook", {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": ts,
        "webhook-signature": "v1," + sig,
      },
      body,
    });

    const result = await res.json();
    if (!res.ok || result.sample !== sample || !result.trace)
      throw Error("Worker evaluation mismatch " + sample);
    const { source, trace, intent } = result;
    for (const { source: t, failure, raw } of trace) {
      const r = row(t);
      r.attempts++;
      if (failure) {
        r.failures++;
        errors.push([sample + 1, t, failure]);
      } else r.rawCorrect += +(raw === expected);
    }
    const selected = row(trace.length ? source : "fast");
    selected.selected++;
    selected.correct += +(expected === intent);
    correct += +(intent === expected);
    language += +(result.language === mock.language);
    done++;
    if (
      ["采购清单", "哪些要买"].includes(text) ||
      intent !== expected ||
      result.language !== mock.language ||
      trace.some((t) => t.raw && t.raw !== expected)
    )
      console.log(sample + 1, text, JSON.stringify(result), expected);
    if (done % 15 === 0) console.log("processed", done, "correct", correct);
  }
}
await Promise.all([next(), next(), next()]);
console.log(JSON.stringify({ done, correct, language, counts, errors }));
