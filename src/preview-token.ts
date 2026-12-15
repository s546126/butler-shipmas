// One-time tokens for the web preview. The page receives one when it loads
// and every reply carries the next one. A token is an HMAC-SHA256 over a
// random nonce, an expiry and a session id, keyed by a Worker secret. The
// browser never holds a long-lived key; the guard spends each nonce once.

export const TOKEN_TTL_MS = 5 * 60 * 1000;

export interface TokenClaims {
  nonce: string;
  exp: number;
  sid: string;
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const unb64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const randomId = (bytes: number) =>
  b64url(crypto.getRandomValues(new Uint8Array(bytes)));

async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export function usableSecret(secret?: string): secret is string {
  return typeof secret === "string" && secret.length >= 32;
}

export async function issueToken(
  secret: string,
  sid = randomId(12),
  now = Date.now(),
) {
  const claims: TokenClaims = {
    nonce: randomId(16),
    exp: now + TOKEN_TTL_MS,
    sid,
  };
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)),
  );
  return "v1." + body + "." + b64url(sig);
}

// Returns the claims of a well-formed, correctly signed, unexpired token.
// Whether its nonce was already spent is the guard's job.
export async function readToken(
  secret: string,
  token: unknown,
  now = Date.now(),
): Promise<TokenClaims | undefined> {
  if (typeof token !== "string" || token.length > 400) return;
  const [version, body, sig, extra] = token.split(".");
  if (version !== "v1" || !body || !sig || extra !== undefined) return;
  let valid = false;
  try {
    valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      unb64url(sig),
      enc.encode(body),
    );
  } catch {
    return;
  }
  if (!valid) return;
  let claims: TokenClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(unb64url(body)));
  } catch {
    return;
  }
  if (
    typeof claims?.nonce !== "string" ||
    typeof claims.sid !== "string" ||
    typeof claims.exp !== "number" ||
    !/^[\w-]{16,40}$/.test(claims.nonce) ||
    !/^[\w-]{8,40}$/.test(claims.sid) ||
    claims.exp <= now ||
    claims.exp > now + TOKEN_TTL_MS
  )
    return;
  return claims;
}
