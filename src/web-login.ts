import { savePurchase } from "./family-purchases";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env, Store } from "./core";
import { digest, newToken } from "./private-links";
import { accountPage } from "./web-page";

const providers = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    keys: createRemoteJWKSet(
      new URL("https://www.googleapis.com/oauth2/v3/certs"),
    ),
  },
  apple: {
    authorize: "https://appleid.apple.com/auth/authorize",
    token: "https://appleid.apple.com/auth/token",
    issuer: ["https://appleid.apple.com"],
    keys: createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys")),
  },
};
type Provider = keyof typeof providers;
function client(e: Env, p: Provider) {
  const [id, secret] =
    p === "google"
      ? [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET]
      : [e.APPLE_CLIENT_ID, e.APPLE_CLIENT_SECRET];
  return id?.trim() && secret?.trim() ? { id, secret } : undefined;
}
export function webEnabled(e: Env) {
  try {
    return (
      !!e.WEB_ORIGIN &&
      e.WEB_ORIGIN.startsWith("https://") &&
      new URL(e.WEB_ORIGIN).origin === e.WEB_ORIGIN &&
      !!(client(e, "google") || client(e, "apple"))
    );
  } catch {
    return false;
  }
}
const sessionName = "__Host-butler";
const flowName = "__Host-butler-flow";
const cookie = (name: string, value: string, ttl: number) =>
  name +
  "=" +
  value +
  "; Max-Age=" +
  ttl +
  "; Path=/; Secure; HttpOnly; SameSite=Lax";
function read(req: Request, key: string) {
  return (
    (req.headers.get("Cookie") || "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(key + "="))
      ?.slice(key.length + 1) || ""
  );
}
const opaque = /^[A-Za-z0-9_-]{43}$/;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
function redirect(to: string, ...cookies: string[]) {
  const h = new Headers({ ...headers, Location: to });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers: h });
}
const failure = (status: number) => new Response(null, { status, headers });
const sessionLife = 12 * 3600;
const callback = (db: Store, p: Provider) =>
  db.env.WEB_ORIGIN + "/auth/" + p + "/callback";
const home = (zh: boolean) => "/app?lang=" + (zh ? "zh" : "en");
async function start(db: Store, p: Provider, zh: boolean) {
  const c = client(db.env, p);
  if (!c) return failure(404);
  const browser = newToken(),
    state = newToken();
  const url = new URL(providers[p].authorize);
  const params = url.searchParams;
  params.set("client_id", c.id);
  params.set("redirect_uri", callback(db, p));
  params.set("response_type", "code");
  params.set("response_mode", "query");
  params.set("state", state);
  params.set("nonce", await digest("nonce:" + p + ":" + browser));
  // Apple code-only mode requests no name/email, permits query callbacks
  // and does not advertise PKCE. Both providers bind the signed nonce.
  if (p === "google") {
    params.set("scope", "openid");
    params.set("code_challenge_method", "S256");
    params.set("code_challenge", await digest(browser));
  }
  await db.batch([
    db.stmt("DELETE FROM web_flows WHERE expires_at<=?", db.now),
    db.stmt("DELETE FROM web_sessions WHERE expires_at<=?", db.now),
    db.stmt("DELETE FROM web_codes WHERE expires_at<=?", db.now),
    db.stmt(
      "INSERT INTO web_flows VALUES(?,?,?,?,?)",
      await digest(state),
      await digest(browser),
      p,
      zh ? "zh" : "en",
      db.now + 600,
    ),
  ]);
  return redirect(url.href, cookie(flowName, browser, 600));
}
async function complete(db: Store, req: Request, p: Provider, zh: boolean) {
  const c = client(db.env, p),
    config = providers[p],
    q = new URL(req.url).searchParams;
  const browser = read(req, flowName),
    state = q.get("state") ?? "",
    code = q.get("code");
  const fail = () =>
    redirect(home(zh) + "&error=login", cookie(flowName, "", 0));
  if (
    !c ||
    !opaque.test(browser) ||
    !opaque.test(state) ||
    q.getAll("state").length !== 1
  )
    return fail();
  const flow = await db
    .stmt(
      "DELETE FROM web_flows WHERE state_hash=? AND browser_hash=? AND provider=? AND expires_at>? RETURNING lang",
      await digest(state),
      await digest(browser),
      p,
      db.now,
    )
    .first<{ lang: string }>();
  if (!flow) return fail();
  zh = flow.lang === "zh";
  if (
    q.has("error") ||
    !code ||
    code.length > 4096 ||
    q.getAll("code").length !== 1
  )
    return fail();
  try {
    const body = new URLSearchParams({
      code,
      client_id: c.id,
      client_secret: c.secret,
      grant_type: "authorization_code",
      redirect_uri: callback(db, p),
    });
    if (p === "google") body.set("code_verifier", browser);
    const result = await fetch(config.token, {
      method: "POST",
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) return fail();
    const { id_token } = await result.json<{ id_token?: string }>();
    if (!id_token) return fail();
    const { payload } = await jwtVerify(id_token, config.keys, {
      algorithms: ["RS256"],
      issuer: config.issuer,
      audience: c.id,
      requiredClaims: ["sub", "exp", "iat", "nonce"],
      maxTokenAge: "10m",
      clockTolerance: 5,
    });
    if (
      !payload.sub ||
      typeof payload.sub !== "string" ||
      payload.aud !== c.id ||
      (payload.azp !== undefined && payload.azp !== c.id) ||
      payload.nonce !== (await digest("nonce:" + p + ":" + browser))
    )
      return fail();
    const id = newToken();
    await db.batch([
      db.stmt(
        "DELETE FROM web_sessions WHERE digest=?",
        await digest(read(req, sessionName)),
      ),
      db.stmt(
        "INSERT INTO web_sessions VALUES(?,?,?,?)",
        await digest(id),
        await digest(p + ":" + payload.sub),
        p,
        db.now + sessionLife,
      ),
    ]);
    return redirect(
      home(zh),
      cookie(flowName, "", 0),
      cookie(sessionName, id, sessionLife),
    );
  } catch {
    return fail();
  }
}

// A private SMS proves current membership. Neither the household invite code
// nor a provider's email address is used for linking.
export async function webCommand(
  db: Store,
  handle: string,
  chat: string,
  text: string,
) {
  const zh = /[\u4e00-\u9fff]/.test(text);
  if (/^(关闭网页登录|disable web login)$/i.test(text)) {
    await db.batch([
      db.stmt("DELETE FROM web_codes WHERE handle=?", handle),
      db.stmt("DELETE FROM web_links WHERE handle=?", handle),
    ]);
    return zh ? "网页绑定和登录已撤销。" : "Web links and sessions revoked.";
  }
  const code = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32],
  ).join("");
  const changed = await db.run(
    `INSERT INTO web_codes
    SELECT handle, household_id, chat_id, ?, ? FROM members
    WHERE handle=? AND chat_id=? AND opted_out=0
     ON CONFLICT(handle) DO UPDATE SET household_id=excluded.household_id,chat_id=excluded.chat_id,
       digest=excluded.digest,expires_at=excluded.expires_at`,
    await digest(code),
    db.now + 600,
    handle,
    chat,
  );
  if (!changed) return;
  const formatted = "WB-" + code.match(/.{4}/g)!.join("-");
  return (
    (zh
      ? "网页绑定码（10 分钟内有效，仅限本人，切勿转发）"
      : "Web link code (10 minutes, never share it)") +
    "\n" +
    formatted +
    "\n" +
    db.env.WEB_ORIGIN +
    home(zh)
  );
}
async function bind(db: Store, req: Request, session: string, zh: boolean) {
  if (
    !req.headers
      .get("Content-Type")
      ?.startsWith("application/x-www-form-urlencoded")
  )
    return failure(415);
  if (Number(req.headers.get("Content-Length")) > 256) return failure(413);
  const code = (new URLSearchParams(await req.text()).get("code") || "")
    .replace(/[\s-]/g, "")
    .toUpperCase()
    .replace(/^WB(?=.{16}$)/, "");
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code))
    return redirect(home(zh) + "&error=pair");
  // A successful link invalidates all other unpaired sessions for this
  // identity. A prior login in another browser cannot gain access silently.
  const insert = `INSERT INTO web_links(subject,provider,handle,household_id)
      SELECT s.subject,s.provider,m.handle,m.household_id FROM web_sessions s
      JOIN web_codes c ON c.digest=?
      JOIN members m ON m.handle=c.handle AND m.chat_id=c.chat_id AND m.household_id=c.household_id
      WHERE s.digest=? AND s.expires_at>? AND c.expires_at>? AND m.opted_out=0`;
  const args = [await digest(code), session, db.now, db.now];
  if (db.env.DB.dialect === "postgres") {
    // Lock the one-use code through the insert and the consumption trigger,
    // including races between different providers. Revoke only on success.
    const linked = await db
      .stmt(
        `WITH linked AS (
         ${insert} FOR UPDATE OF c,m ON CONFLICT DO NOTHING RETURNING subject
       ), revoked AS (
         DELETE FROM web_sessions WHERE digest<>? AND subject IN (SELECT subject FROM linked)
       ) SELECT 1 AS ok FROM linked`,
        ...args,
        session,
      )
      .first();
    return redirect(home(zh) + (linked ? "" : "&error=pair"));
  }
  const [result] = await db.batch([
    db.stmt(insert + " ON CONFLICT DO NOTHING", ...args),
    db.stmt(
      `DELETE FROM web_sessions WHERE digest<>? AND subject=(
      SELECT subject FROM web_sessions WHERE digest=? AND changes()=1)`,
      session,
      session,
    ),
  ]);
  return redirect(home(zh) + (result.meta.changes ? "" : "&error=pair"));
}
export async function webRequest(req: Request, db: Store, zh: boolean) {
  const url = new URL(req.url),
    path = url.pathname;
  if (!webEnabled(db.env) || url.origin !== db.env.WEB_ORIGIN)
    return failure(404);
  const action = path.match(/^\/auth\/(google|apple)\/(start|callback)$/);
  if (req.method === "GET" && action?.[2] === "callback")
    return complete(db, req, action[1] as Provider, zh);
  const raw = read(req, sessionName);
  const session = opaque.test(raw) ? await digest(raw) : "";
  if (req.method === "POST") {
    if (req.headers.get("Origin") !== db.env.WEB_ORIGIN) return failure(403);
    if (path === "/app" && url.searchParams.get("view") === "purchases") {
      const status = await savePurchase(db, req, session);
      if (status === 403 || status === 413 || status === 415)
        return failure(status);
      return redirect(
        home(zh) +
          "&view=purchases&result=" +
          (status === 200 ? "saved" : status === 409 ? "changed" : "invalid"),
      );
    }
    if (action?.[2] === "start") return start(db, action[1] as Provider, zh);
    if (path === "/auth/logout") {
      await db.run("DELETE FROM web_sessions WHERE digest=?", session);
      return redirect(
        home(zh),
        cookie(sessionName, "", 0),
        cookie(flowName, "", 0),
      );
    }
    if (path === "/auth/link")
      return session ? bind(db, req, session, zh) : failure(401);
  }
  if (req.method !== "GET" || path !== "/app") return failure(405);
  return accountPage(
    db,
    session,
    url,
    zh,
    headers,
    !!client(db.env, "google"),
    !!client(db.env, "apple"),
  );
}
