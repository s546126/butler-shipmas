import { it, expect, vi, afterEach } from "vitest";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { fixture } from "./setup";
import worker from "../src/index";
import { handle } from "../src/service";
import { digest } from "../src/private-links";

const origin = "https://household.invalid";
const pair = await generateKeyPair("RS256");
const publicKey = {
  ...(await exportJWK(pair.publicKey)),
  kid: "fixture",
  alg: "RS256",
};
const where = (r: Response) => r.headers.get("location")!;
const cookie = (r: Response) => r.headers.getSetCookie().at(-1)!.split(";")[0];
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const f = fixture();
  // Use the Worker's clock for both inbound SMS and web requests.
  Object.assign(f.db, { now: Date.now() / 1000 });
  Object.assign(f.env, {
    WEB_ORIGIN: origin,
    GOOGLE_CLIENT_ID: "google-test",
    APPLE_CLIENT_ID: "apple-test",
    GOOGLE_CLIENT_SECRET: "test-secret",
    APPLE_CLIENT_SECRET: "test-secret",
  });
  const get = (path: string, cookie = "") =>
    worker.fetch(
      new Request(origin + path, { headers: { cookie } }),
      f.env,
      {} as any,
    );
  const post = (path: string, cookie = "", code = "", source = origin) =>
    worker.fetch(
      new Request(origin + path, {
        method: "POST",
        headers: { cookie, origin: source },
        body: new URLSearchParams({ code }),
      }),
      f.env,
      {} as any,
    );
  const start = async (provider: string) => {
    const r = await post("/auth/" + provider + "/start?lang=zh");
    const url = new URL(where(r)),
      q = url.searchParams;
    expect(q.get("redirect_uri")).toBe(
      origin + "/auth/" + provider + "/callback",
    );
    expect(q.get("response_type")).toBe("code");
    expect(q.get("response_mode")).toBe("query");
    expect(q.get("scope")).toBe(provider === "apple" ? null : "openid");
    expect(r.headers.get("set-cookie")).toContain(
      "Secure; HttpOnly; SameSite=Lax",
    );
    return {
      q,
      browser: cookie(r),
      callback:
        "/auth/" + provider + "/callback?code=test&state=" + q.get("state"),
    };
  };
  const login = async (
    p = "google",
    overrides: Record<string, unknown> = {},
    badSignature = false,
  ) => {
    const flow = await start(p);
    const key = badSignature
      ? (await generateKeyPair("RS256")).privateKey
      : pair.privateKey;
    const token = await new SignJWT({
      nonce: flow.q.get("nonce"),
      sub: "identical-provider-id",
      iss:
        p === "google"
          ? "https://accounts.google.com"
          : "https://appleid.apple.com",
      aud: p + "-test",
      exp: Math.floor(Date.now() / 1000) + 300,
      ...overrides,
    })
      .setIssuedAt()
      .setProtectedHeader({ alg: "RS256", kid: "fixture" })
      .sign(key);
    let exchange: URLSearchParams | undefined;
    const mock = vi.fn(async (url: string, opts: any) => {
      if (
        [
          "https://www.googleapis.com/oauth2/v3/certs",
          "https://appleid.apple.com/auth/keys",
        ].includes(url)
      )
        return Response.json({ keys: [publicKey] });
      if (
        url !==
        (p === "google"
          ? "https://oauth2.googleapis.com/token"
          : "https://appleid.apple.com/auth/token")
      )
        throw new Error("unexpected URL");
      exchange = opts.body;
      return Response.json({ id_token: token });
    });
    vi.stubGlobal("fetch", mock);
    const r = await get(flow.callback, flow.browser);
    expect(exchange?.get("redirect_uri")).toBe(flow.q.get("redirect_uri"));
    if (p === "google")
      expect(await digest(exchange!.get("code_verifier")!)).toBe(
        flow.q.get("code_challenge"),
      );
    const calls = mock.mock.calls.length;
    expect(where(await get(flow.callback, flow.browser))).toContain(
      "error=login",
    );
    expect(mock.mock.calls.length).toBe(calls);
    return r;
  };
  const link = async (s: string, who = "a") => {
    const msg = await f.say("网页登录", who);
    const value = msg.split("\n")[1];
    expect(value).toMatch(/^WB-/);
    expect(JSON.stringify(f.rows("SELECT * FROM messages"))).not.toContain(
      value,
    );
    expect(where(await post("/auth/link", s, value))).toBe("/app?lang=en");
    return value;
  };
  return { ...f, get, post, start, login, link };
}
it("keeps login opt-in, restricts start and pairing to the configured origin and provider", async () => {
  const { get, post, env } = setup();
  expect(
    (await post("/auth/google/start", "", "", "https://other.invalid")).status,
  ).toBe(403);
  expect((await post("/auth/link", "", "", "null")).status).toBe(403);
  expect((await get("/auth/logout")).status).toBe(405);
  delete env.APPLE_CLIENT_SECRET;
  expect(await (await get("/app")).text()).not.toContain("/auth/apple/start");
  expect((await post("/auth/apple/start")).status).toBe(404);
  delete env.WEB_ORIGIN;
  expect((await get("/app")).status).toBe(404);
});
it("checks browser, expiry, provider and state before talking to an identity service", async () => {
  const { start, get, sql } = setup();
  const mock = vi.fn();
  vi.stubGlobal("fetch", mock);
  const { callback, browser } = await start("apple");
  for (const [path, jar] of [
    [callback, ""],
    [callback.replace("apple", "google"), browser],
    [callback + "x", browser],
    [callback + "&state=other", browser],
  ])
    expect(where(await get(path, jar))).toContain("error=login");
  sql.exec("UPDATE web_flows SET expires_at=0");
  expect(where(await get(callback, browser))).toContain("error=login");
  expect(mock).not.toHaveBeenCalled();
});
it.each([
  { iss: "https://other.invalid" },
  { aud: "other" },
  { nonce: "other" },
  { azp: "other" },
  { exp: 1 },
  { sub: "" },
])("checks signed claims %j", async (overrides) => {
  const { login, first } = setup();
  expect(where(await login("google", overrides))).toContain("error=login");
  expect(first("web_sessions")).toBeUndefined();
});
it("rejects an invalid signature", async () => {
  const { login } = setup();
  expect(where(await login("apple", {}, true))).toContain("error=login");
});
it("Google and Apple require independent links and expose only the active member's inventory and list", async () => {
  const { get, post, login, link, say, rows, first } = setup();
  await say("bought 12 eggs");
  await say("need 2 bags of rice");
  await say("set store rice = Costco");
  await say("need bananas", "b");
  const r = await login();
  expect(where(r)).toBe("/app?lang=zh");
  const g = cookie(r),
    a = cookie(await login("apple"));
  expect(await (await get("/app", g)).text()).toContain("/auth/link");
  const scope = async (session: string) => {
    const res = await get(
      "/app?view=returns&scope=ignored&household_id=2",
      session,
    );
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'none'",
    );
    const text = await res.text();
    expect(text).not.toMatch(
      /chat-a|identical-provider-id|test-secret|rice 2 bags|eggs 12/,
    );
    return text.match(/data-scope="([a-zA-Z0-9_-]{43})"/)?.[1];
  };
  expect(await scope("")).toBeUndefined();
  expect(await scope(g)).toBeUndefined();
  const code = await link(g);
  expect(await (await get("/app", g)).text()).toContain("eggs 12");
  const home = await get("/app?view=shopping&household_id=2", g);
  expect(home.headers.get("cache-control")).toContain("no-store");
  const html = await home.text();
  expect(html).toContain("rice 2 bags");
  expect(html).toContain("Costco");
  expect(html).not.toMatch(/banana|chat-a|identical-provider-id|test-secret/);
  expect(html).not.toContain(first("households").code);
  expect(where(await post("/auth/link", a, code))).toContain("error=pair");
  expect(await (await get("/app", a)).text()).toContain("/auth/link");
  await link(a, "b");
  const googleScope = await scope(g);
  expect(googleScope).toBeTruthy();
  expect(await scope(a)).toBeTruthy();
  expect(await scope(a)).not.toBe(googleScope);
  expect(await (await get("/app?view=shopping", a)).text()).toContain("banana");
  expect(rows("SELECT * FROM web_links")).toHaveLength(2);
  await post("/auth/logout", g);
  expect(await scope(g)).toBeUndefined();
  expect(await (await get("/app", g)).text()).toContain("/auth/google/start");
  const again = cookie(await login());
  expect(await (await get("/app", again)).text()).toContain("eggs 12");
  expect(await scope(again)).toBe(googleScope);
  await say("关闭网页登录");
  expect(await scope(again)).toBeUndefined();
  expect(await (await get("/app", again)).text()).not.toContain("eggs 12");
  expect(await (await get("/app?view=shopping", a)).text()).toContain("banana");
  await say("STOP", "b");
  expect(rows("SELECT * FROM web_sessions")).toHaveLength(0);
  expect(rows("SELECT * FROM web_links")).toHaveLength(0);
  expect(await say("web login", "b")).toBeUndefined();
  expect(first("items").qty).toBe(12);
});
it("declines groups, new senders, wrong chats, expired codes and sessions, and revokes on moving", async () => {
  const { get, post, login, link, say, event, db, sql, rows } = setup();
  expect(await say("web login")).toBeUndefined();
  await say("need milk");
  const e = event("网页登录");
  Object.assign(e.data.chat, { is_group: true });
  expect(await handle(db, e)).toEqual([]);
  const wrong = event("web login");
  wrong.data.chat.id = "wrong";
  expect(await handle(db, wrong)).toEqual([]);
  const value = (await say("web login")).split("\n")[1];
  expect(await say(value)).toBeUndefined();
  sql.exec("UPDATE web_codes SET expires_at=0");
  const g = cookie(await login());
  expect(where(await post("/auth/link", g, value))).toContain("error=pair");
  await link(g);
  sql.exec("UPDATE web_sessions SET expires_at=0");
  expect(await (await get("/app?view=shopping", g)).text()).not.toContain(
    "milk",
  );
  const relog = cookie(await login());
  await say("need eggs", "b");
  sql.exec("UPDATE members SET household_id=2 WHERE handle='a'");
  expect(rows("SELECT * FROM web_sessions")).toHaveLength(0);
  expect(await (await get("/app", relog)).text()).toContain(
    "/auth/google/start",
  );
});
it("keeps old unlinked sessions private, and handles concurrent pairing only once", async () => {
  const { get, post, login, say, rows } = setup();
  await say("need milk");
  const old = cookie(await login()),
    g = cookie(await login()),
    a = cookie(await login("apple"));
  const sms = await say("web login");
  const results = await Promise.all(
    [g, a].map((s) => post("/auth/link", s, sms.split("\n")[1])),
  );
  expect(results.filter((r) => !where(r).includes("error"))).toHaveLength(1);
  expect(rows("SELECT * FROM web_links")).toHaveLength(1);
  expect(await (await get("/app?view=shopping", old)).text()).not.toContain(
    "milk",
  );
  expect(rows("SELECT * FROM web_codes")).toHaveLength(0);
});

function familyFixture() {
  const f = setup();
  const path = "/app?lang=zh&view=purchases";
  const open = async (session: string, params = "") => {
    const resp = await f.get(path + params, session);
    expect(resp.headers.get("cache-control")).toContain("no-store");
    const html = await resp.text();
    const guard = html.match(/data-guard="([^"]+)"/)?.[1] ?? "";
    const data = html.match(/data-records="([^"]+)"/)?.[1] ?? "[]";
    return {
      guard,
      entries: JSON.parse(
        data.replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
      ),
    };
  };
  const submit = (
    session: string,
    data: Record<string, string>,
    source = origin,
  ) =>
    worker.fetch(
      new Request(origin + path, {
        method: "POST",
        headers: { cookie: session, origin: source },
        body: new URLSearchParams(data),
      }),
      f.env,
      {} as any,
    );
  return { ...f, open, submit };
}

it("keeps separate packages for two egg purchases, independent of the stock balance", async () => {
  const { say, first, rows, login, link, open, submit, get } = familyFixture();
  await say("need eggs");
  await say("set store eggs = Costco");
  expect(first("family_purchases")).toBeUndefined();
  await say("买了12个鸡蛋");
  const session = cookie(await login());
  await link(session);
  const { guard, entries } = await open(session);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    buyer: "",
    shop: "",
    purchased: "",
    bestBefore: "",
    source: "sms",
    mine: true,
    quantity: "12个",
  });
  const firstLot = {
    guard,
    id: entries[0].id,
    revision: "1",
    operation: "save",
    buyer: "小林",
    item: "鸡蛋",
    quantity: "12个",
    shop: "Market A",
    purchased: "2020-01-01",
    bestBefore: "2020-01-12",
  };
  expect(where(await submit(session, firstLot))).toContain("result=saved");
  await say("bought 6 eggs");
  expect(first("items").qty).toBe(18);
  const batch = (await open(session)).entries.find(
    (r: any) => r.id !== firstLot.id,
  );
  expect(batch).toMatchObject({
    buyer: "",
    shop: "",
    purchased: "",
    bestBefore: "",
  });
  expect(batch.quantity).toMatch(/^6/);
  const secondLot = {
    ...firstLot,
    id: batch.id,
    buyer: "Sam",
    shop: "Market B",
    quantity: "6个",
    purchased: "2020-01-04",
    bestBefore: "2020-01-19",
  };
  expect(where(await submit(session, secondLot))).toContain("result=saved");
  const two = (await open(session)).entries;
  expect(two).toHaveLength(2);
  expect(two[0]).toMatchObject({
    buyer: "Sam",
    quantity: "6个",
    shop: "Market B",
    bestBefore: "2020-01-19",
    revision: 2,
  });
  expect(two[1]).toMatchObject({
    buyer: "小林",
    quantity: "12个",
    shop: "Market A",
    bestBefore: "2020-01-12",
    revision: 2,
  });
  expect((await open(session, "&filter=soon")).entries).toHaveLength(0);
  expect((await open(session, "&filter=late")).entries[0].id).toBe(firstLot.id);
  expect(first("items").qty).toBe(18);
  await say("用了4个鸡蛋");
  expect(first("items").qty).toBe(14);
  expect((await open(session)).entries).toEqual(two);
  expect(await (await get("/app", session)).text()).not.toMatch(
    /Market A|Market B|2020-01/,
  );
  expect(rows("SELECT * FROM inv_log")).toHaveLength(3);
});

it("limits reviewed fields and edits to the active reporter while sharing reads with the household", async () => {
  const { say, first, rows, login, link, open, submit, post } = familyFixture();
  await say("need milk");
  await say("join " + first("households").code, "b");
  await say("need bread", "c");
  const me = cookie(await login()),
    relative = cookie(await login("apple")),
    other = cookie(await login("google", { sub: "other" }));
  expect((await open(me)).guard).toBe("");
  await link(me);
  await link(relative, "b");
  await link(other, "c");
  const guard = (await open(me)).guard;
  const form = {
    guard,
    id: "1".repeat(32),
    revision: "0",
    operation: "save",
    buyer: "A",
    shop: "North",
    item: "牛奶",
    quantity: "2 盒",
    purchased: "2020-02-29",
    bestBefore: "2020-03-04",
  };
  expect((await submit(me, form, "https://other.invalid")).status).toBe(403);
  expect((await submit(relative, form)).status).toBe(403);
  for (const bad of [
    { price: "4.99" },
    { household_id: "2" },
    { reporter_key: "b" },
    { item: "<img>" },
    { quantity: "-2" },
    { purchased: "2021-02-29" },
    { bestBefore: "2020-01-01" },
    { buyer: "tel 5555555555" },
  ]) {
    expect(where(await submit(me, { ...form, ...bad }))).toContain(
      "result=invalid",
    );
  }
  expect(first("family_purchases")).toBeUndefined();
  expect(where(await submit(me, form))).toContain("result=saved");
  expect(where(await submit(me, form))).toContain("result=changed");
  expect(rows("SELECT * FROM family_purchases")).toHaveLength(1);
  const shared = await open(relative);
  expect(shared.entries[0]).toMatchObject({
    mine: false,
    quantity: "2 盒",
    item: "牛奶",
    buyer: "A",
    shop: "North",
  });
  expect(JSON.stringify(shared.entries)).not.toMatch(
    /household|handle|reporter|price|scope|subject/,
  );
  expect((await open(other, "&household_id=1")).entries).toEqual([]);
  for (const s of [relative, other]) {
    const auth = (await open(s)).guard;
    for (const op of ["save", "remove"])
      expect(
        where(
          await submit(s, {
            ...form,
            guard: auth,
            operation: op,
            revision: "1",
            shop: "wrong",
          }),
        ),
      ).toContain("result=changed");
  }
  expect(first("family_purchases").shop).toBe("North");
  const edit = { ...form, revision: "1", shop: "East", bestBefore: "" };
  expect(where(await submit(me, edit))).toContain("result=saved");
  expect(where(await submit(me, edit))).toContain("result=changed");
  expect(
    where(await submit(me, { ...form, revision: "2", operation: "remove" })),
  ).toContain("result=saved");
  expect(first("family_purchases")).toBeUndefined();
  expect(first("items")).toBeUndefined();
  await post("/auth/logout", me);
  expect((await submit(me, form)).status).toBe(403);
  await say("STOP", "b");
  expect(
    (await submit(relative, { ...form, guard: shared.guard })).status,
  ).toBe(403);
});

it("filters package dates before pagination, including current and seventh days", async () => {
  const { say, login, link, open, sql, db } = familyFixture();
  await say("bought 2 bags of rice");
  const me = cookie(await login());
  await link(me);
  const all = (await open(me)).entries;
  expect(all[0].quantity).toMatch(/^2 bag/);
  const { local } = await import("../src/schedule");
  const day = local(db.now);
  const insert = sql.prepare(
    "INSERT INTO family_purchases (id,household_id,reporter_key,item,best_before,logged_day,recorded_at,source) VALUES (lower(hex(randomblob(16))),1,'test',?,?,?,?, 'entry')",
  );
  for (const offset of [8, 7, 0, -1])
    insert.run(
      "pack " + offset,
      day.plus({ days: offset }).toISODate(),
      day.toISODate(),
      db.now - 200,
    );
  for (let i = 0; i < 50; i++)
    insert.run("other " + i, "", day.toISODate(), db.now - i);
  expect((await open(me)).entries).toHaveLength(50);
  expect((await open(me, "&page=1")).entries).toHaveLength(5);
  expect(
    (await open(me, "&filter=soon")).entries.map((r: any) => r.item),
  ).toEqual(["pack 0", "pack 7"]);
  expect(
    (await open(me, "&filter=late")).entries.map((r: any) => r.item),
  ).toEqual(["pack -1"]);
});
