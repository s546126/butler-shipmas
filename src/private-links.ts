import type { Store } from "./core";

const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
export async function digest(token: string) {
  return encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  );
}

export function newToken() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

export function privateOrigin(db: Store) {
  // Never trust the inbound webhook's Host header to decide where to send a capability.
  const origin = new URL(
    db.env.EXPORT_ORIGIN ??
      (db.env.MOCK === "true" && !db.env.LINQ_API_KEY
        ? "https://localhost:8787"
        : "https://butler.vvtao.app"),
  );
  if (origin.protocol !== "https:" || origin.username || origin.password)
    throw new Error("Expected HTTPS export origin");
  return origin.origin;
}
