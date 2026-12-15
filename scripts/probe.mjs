import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createHmac, randomUUID } from "node:crypto";
const secret = parseEnv(
  readFileSync(new URL("../../.env", import.meta.url), "utf8"),
).LINQ_WEBHOOK_SECRET;
if (!secret) throw Error("Missing webhook secret");
const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
const tiers = process.argv.slice(2);
for (const tier of tiers.length
  ? tiers
  : [
      "nebius",
      "claude-haiku-5-5",
      "gemini-4-hydrogen-low",
      "workers",
      "rules",
      "auto",
    ]) {
  const id = randomUUID(),
    ts = String(Math.floor(Date.now() / 1000)),
    body = JSON.stringify({ event_type: "butler.probe", event_id: id, tier });
  const sig = createHmac("sha256", key)
    .update(id + "." + ts + "." + body)
    .digest("base64");
  const start = Date.now();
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
  const { source, reason, ok } = await res.json();
  console.log(
    tier,
    res.status,
    source,
    ok,
    reason ?? "",
    Date.now() - start,
    "ms",
  );
  if (!res.ok || !ok || (tier !== "auto" && source !== tier))
    process.exitCode = 1;
}
