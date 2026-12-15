import type { Env } from "./core";
import type { EventData } from "./service";

const project = "butler-b34b60";
const endpoint = "https://app.merryshipmas.com/api/v1/public/users";
const scoresLock = Date.parse("2026-12-24T12:00:00Z");
let warned = false;

// Called only for a reply accepted by Linq, inside the signed webhook's waitUntil.
// Match the event's HMAC format. The platform, not a local user table, deduplicates.
export async function countLinqSender(
  env: Env,
  event: EventData,
  sender: string,
) {
  const key = env.MS_INGEST_KEY?.trim();
  const data = event.data;
  if (
    !key ||
    !env.LINQ_API_KEY ||
    env.MOCK === "true" ||
    Date.now() >= scoresLock ||
    event.event_type !== "message.received" ||
    !data ||
    data.is_group ||
    data.chat?.is_group ||
    !sender.trim()
  )
    return;
  try {
    const enc = new TextEncoder();
    const hmac = await crypto.subtle.importKey(
      "raw",
      enc.encode(key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = await crypto.subtle.sign(
      "HMAC",
      hmac,
      enc.encode(`${project}:linq:${sender.trim()}`),
    );
    const id = Array.from(new Uint8Array(digest, 0, 12), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MS-Ingest-Key": key },
      body: JSON.stringify({
        project_id: project,
        channel: "linq",
        hashed_person_id: "u_" + id,
      }),
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    });
    await res.body?.cancel();
    if (res.ok) return;
  } catch {
    // No provider response, error details or sender identifiers in logs.
  }
  if (!warned) {
    warned = true;
    console.warn("Merry Shipmas user counter unavailable.");
  }
}
