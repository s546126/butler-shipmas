import { it, expect, vi, afterEach } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import { fixture } from "./setup";
import worker from "../src/index";
import { handle, optOut } from "../src/service";
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const f = fixture(),
    key = randomBytes(32),
    wait: Promise<any>[] = [];
  f.env.LINQ_WEBHOOK_SECRET = "whsec_" + key.toString("base64");
  const request = (path: string, body?: string, headers = {}) =>
    worker.fetch(
      new Request("https://test.invalid" + path, {
        method: body ? "POST" : "GET",
        body,
        headers,
      }),
      f.env,
      { waitUntil: (p) => wait.push(p) } as any,
    );
  const sign = (body: string, age = 0) => {
    const ts = Math.floor(Date.now() / 1000) - age;
    return {
      "webhook-id": "m",
      "webhook-timestamp": String(ts),
      "webhook-signature":
        "v1,AAAA v1," +
        createHmac("sha256", key)
          .update("m." + ts + "." + body)
          .digest("base64"),
    };
  };
  return { ...f, request, sign, wait };
}
it("reference HMAC, multiple signatures, tampered body/id, timestamp, no secret", async () => {
  const { request, event, sign, sent, env } = setup(),
    body = JSON.stringify(event("买了2打鸡蛋"));
  const headers = sign(body);
  for (const h of [
    {},
    sign(body, 600),
    sign(body, -600),
    { ...headers, "webhook-id": "other" },
  ])
    expect((await request("/webhook", body, h)).status).toBe(401);
  expect((await request("/webhook", body + " ", headers)).status).toBe(401);
  expect(sent()).toHaveLength(0);
  env.MOCK = "true";
  const ok = await request("/webhook", body, headers);
  expect(ok.status).toBe(200);
  expect((await ok.json()).replies[0]).toContain("鸡蛋 +24");
  expect((await request("/webhook", "{", sign("{"))).status).toBe(400);
  delete env.LINQ_WEBHOOK_SECRET;
  env.LINQ_API_KEY = crypto.randomUUID();
  expect((await request("/webhook", body, headers)).status).toBe(401);
});
it("live async ack, chat id, opt-out failure", async () => {
  const { env, request, event, sign, wait, sent, first } = setup();
  const send = vi
    .fn()
    .mockResolvedValue(Response.json({ code: 2024 }, { status: 403 }));
  vi.stubGlobal("fetch", send);
  env.LINQ_API_KEY = crypto.randomUUID();
  const body = JSON.stringify(event("need milk"));
  const res = await request("/webhook", body, sign(body));
  expect(await res.json()).toEqual({ ok: true });
  await Promise.all(wait);
  expect(send.mock.calls[0][0]).toContain("/v3/chats/chat-a/messages");
  expect(
    JSON.parse(send.mock.calls[0][1].body).message.parts[0].value,
  ).toContain("milk");
  expect(sent()[0].status).toBe("opted_out");
  expect(first("members").opted_out).toBe(1);
});
it("mock routes and production isolation", async () => {
  const { env, request } = setup();
  env.MOCK = "true";
  expect(await (await request("/healthz")).json()).toEqual({
    ok: true,
    mock: true,
  });
  expect(await (await request("/mock")).text()).toContain("/mock/message");
  expect(
    (
      await (
        await request(
          "/mock/message",
          JSON.stringify({ from: "test", text: "hello" }),
        )
      ).json()
    ).replies.length,
  ).toBe(1);
  env.LINQ_API_KEY = crypto.randomUUID();
  expect((await request("/mock/message", "{}")).status).toBe(404);
  expect((await request("/mock")).status).toBe(404);
});
it.each([
  ["", "en"],
  ["fr-FR", "fr"],
  ["pt-BR", "en"],
  ["zh-CN,en;q=0.8", "zh"],
  ["en-US,zh;q=0.1", "en"],
  ["en;q=0.3,zh-TW;q=0.9", "zh"],
  ["zh;q=0", "en"],
])("language %s", async (header, l) => {
  const { request } = setup();
  const r = await request("/", undefined, { "accept-language": header }),
    html = await r.text();
  expect(r.headers.get("content-language")).toBe(l);
  expect(html).toContain('<html lang="' + l + '">');
  expect(html).toContain(
    'property="og:title" content="' +
      html.match(/<title>(.*?)<\/title>/)[1] +
      '"',
  );
  if (l === "en")
    expect(html.replace(/<select.*?<\/select>/s, "")).not.toMatch(/[一-鿿]/);
  else expect(html).not.toContain("Your household");
});
it("dedup and ignoring non-inbound events", async () => {
  const { db, event, sent } = fixture(),
    e = event("need milk");
  expect(await handle(db, e)).toHaveLength(1);
  expect(await handle(db, e)).toEqual([]);
  const me = event("hi");
  me.data.sender_handle.is_me = true;
  await handle(db, me);
  await handle(db, { ...event("hi"), event_type: "message.delivered" });
  expect(sent()).toHaveLength(1);
});
it("health suppresses delivery while recording stock", async () => {
  const { db, event, sent, first } = fixture(),
    e = event("need milk");
  e.data.chat.health_status = { status: "OPTED_OUT" };
  expect(await handle(db, e)).toEqual([]);
  expect(first("shopping").key).toBe("milk");
  expect(sent()[0].status).toBe("suppressed_opted_out");
});
it("legacy chat format", async () => {
  const { db, first } = fixture();
  const r = await handle(db, {
    event_type: "message.received",
    data: {
      chat_id: "chat-9",
      from: "a",
      message: { parts: [{ type: "text", value: "bought milk" }] },
    },
  });
  expect(r[0]).toContain("milk");
  expect(first("members").chat_id).toBe("chat-9");
});
it("opt-out keywords and resumption", async () => {
  for (const s of [
    "STOP",
    "UNSUBSCRIBE",
    "OPTOUT",
    "CANCEL",
    "END",
    "QUIT",
    "opt out",
    "Opt-Out",
    "退订",
  ])
    expect(optOut(s)).toBe(true);
  for (const s of ["stop by the store", "end", "cancel milk", "Stop"])
    expect(optOut(s)).toBe(false);
  const { say, first } = fixture();
  for (const s of ["STOP", "opt-out", "stop texting me"])
    expect(await say(s)).toBeUndefined();
  expect(first("members").opted_out).toBe(1);
  expect(await say("need milk")).toBeTruthy();
  expect(first("members").opted_out).toBe(0);
});
it("requires a signature for isolated probes and cannot send or store their input", async () => {
  const { request, sign, sent, first, wait } = setup();
  const body = JSON.stringify({
    event_type: "butler.probe",
    tier: "rules",
    data: { text: "clear list" },
  });
  expect((await request("/webhook", body)).status).toBe(401);
  expect(await (await request("/webhook", body, sign(body))).json()).toEqual({
    ok: true,
    source: "rules",
  });
  expect(wait).toHaveLength(0);
  expect(sent()).toHaveLength(0);
  expect(first("members")).toBeUndefined();
});
it("evaluates only signed fixture IDs through the live chain, counting raw errors separately", async () => {
  const { request, sign, env, first, wait } = setup();
  const cases = (await import("./utterances.json")).default;
  env.AG_API_KEY = "fixture";
  env.AG_BASE_URL = "https://ag.taild0f3e.ts.net";
  const post = vi.fn().mockImplementation(async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              intent: "add_shopping",
              language: "zh",
              items: [{ name: "清单" }],
            }),
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", post);
  for (const text of ["采购清单", "哪些要买"]) {
    const body = JSON.stringify({
      event_type: "butler.evaluate",
      sample: cases.findIndex((c) => c.text === text),
    });
    expect((await request("/webhook", body)).status).toBe(401);
    expect(
      await (await request("/webhook", body, sign(body))).json(),
    ).toMatchObject({
      intent: "shopping",
      source: "claude-haiku-5-5",
      trace: [{ source: "claude-haiku-5-5", raw: "need" }],
    });
  }
  expect(post).toHaveBeenCalledTimes(2);
  expect(first("members")).toBeUndefined();
  expect(wait).toHaveLength(0);
});
it("executes the first signed SMS once before onboarding, isolated from identical stock in another family", async () => {
  const { env, say, request, event, sign, first, rows } = setup();
  const sample = (await import("./utterances.json")).default.find(
    (c) => c.firstTurn,
  )!;
  const spec = sample.firstTurn!;
  await say(sample.text, "existing");
  const untouched = first("items");
  env.MOCK = "true";
  const body = JSON.stringify(event(sample.text, "fresh"));
  const send = async () =>
    (await (await request("/webhook", body, sign(body))).json()).replies;
  const [reply] = await send();
  expect(reply.startsWith(spec.prefix)).toBe(true);
  expect(reply.split("\n\n")[1]).toContain(spec.welcome);
  expect(await send()).toEqual([]);
  expect(rows("SELECT * FROM items WHERE updated_by='existing'")).toEqual([
    untouched,
  ]);
  const fresh = rows("SELECT * FROM items WHERE updated_by='fresh'");
  expect(fresh).toHaveLength(1);
  expect(fresh[0]).toMatchObject(spec.stock);
  expect(fresh[0].household_id).not.toBe(untouched.household_id);
  expect(rows("SELECT * FROM inv_log WHERE [by]='fresh'")).toHaveLength(1);
  expect(await say("哪些要买", "fresh")).toContain("1包酸菜包");
  expect(first("shopping")).toBeUndefined();
});
it("answers explicit help on the first turn and shows how to add to an empty list", async () => {
  const { say } = setup();
  expect(await say("帮助")).toMatch(/^可以这样发/);
  expect(await say("哪些要买")).toContain("要买牛奶");
});

function pollFixture(mode = "ok") {
  const f = setup();
  f.env.LINQ_API_KEY = "fictional";
  f.env.LINQ_EXPORT_POLLS = "true";
  f.env.EXPORT_ORIGIN = "https://test.invalid";
  const texts: string[] = [],
    polls: any[] = [];
  const post = vi.fn(async (url: string, init: RequestInit) => {
    // Mirror workerd: redirect "error" throws without fetch_redirect_error.
    if (init.redirect === "error") throw TypeError("Invalid redirect value");
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/messages")) {
      texts.push(body.message.parts[0].value);
      return Response.json({}, { status: 202 });
    }
    if (url.endsWith("/capability/check_imessage")) {
      expect(body).toEqual({ address: "a" });
      if (mode === "rate-limit") return new Response(null, { status: 429 });
      return Response.json({
        address: "a",
        available: mode !== "unsupported",
        selected_service: mode === "downgrade" ? "SMS" : "iMessage",
      });
    }
    if (url.endsWith("/chats/chat-a/polls")) {
      polls.push(body.poll);
      if (mode === "reject") return new Response(null, { status: 403 });
      if (mode === "network") throw Error("Offline");
      const id = "poll-" + polls.length;
      return Response.json(
        {
          chat_id: "chat-a",
          message_id: id,
          poll: {
            options: body.poll.options
              .map((o: any, i: number) => ({
                text: o.text,
                option_id: mode === "invalid" ? "duplicate" : id + "-" + i,
              }))
              .reverse(),
          },
        },
        // Linq documents 200 for POST /v3/chats/{chatId}/polls.
        { status: 200 },
      );
    }
    throw Error("Unexpected request");
  });
  vi.stubGlobal("fetch", post);
  async function dispatch(e: any) {
    const body = JSON.stringify(e);
    const res = await f.request("/webhook", body, f.sign(body));
    expect(res.status).toBe(200);
    await Promise.all(f.wait);
  }
  const sms = (value: string, service = "iMessage") => {
    const e = f.event(value);
    e.data.service = service;
    e.data.chat.is_group = false;
    return dispatch(e);
  };
  const vote = (
    poll: number,
    index: number,
    data = {},
    event_type = "poll.vote.added",
  ) => ({
    event_type,
    event_id: crypto.randomUUID(),
    data: {
      direction: "inbound",
      service: "iMessage",
      chat: { id: "chat-a", is_group: false },
      sender_handle: { handle: "a", is_me: false },
      message_id: "poll-" + poll,
      option_id: "poll-" + poll + "-" + index,
      ...data,
    },
  });
  return { ...f, texts, polls, post, dispatch, sms, vote };
}

it("Linq 2026-02-03 native votes and SMS share a single, scoped, two-stage choice", async () => {
  const { sms, dispatch, vote, texts, polls, request, rows } = pollFixture();
  await sms("need milk");
  await sms("set store milk = Corner Shop");
  await sms("need rice");
  await sms("导出采购清单");
  expect(texts.at(-1)).toContain("回复数字");
  expect(polls[0].options).toEqual([
    { text: "1. 整张清单，按类目分组" },
    { text: "2. 选择一家商店" },
  ]);
  expect(polls[0].idempotency_key).toBeTruthy();
  expect((await request("/webhook", JSON.stringify(vote(1, 0)))).status).toBe(
    401,
  );
  const count = texts.length;
  for (const type of [
    "poll.vote.removed",
    "poll.updated",
    "poll.sent",
    "poll.failed",
  ])
    await dispatch(vote(1, 0, {}, type));
  for (const data of [
    { direction: "outbound" },
    { service: "SMS" },
    { sender_handle: { handle: "a", is_me: true } },
    { sender_handle: { handle: "other", is_me: false } },
    { chat: { id: "wrong", is_group: false } },
    { chat: { id: "chat-a", is_group: true } },
    {
      chat: {
        id: "chat-a",
        is_group: false,
        health_status: { status: "OPTED_OUT" },
      },
    },
    { message_id: "wrong" },
    { option_id: "appended" },
  ])
    await dispatch(vote(1, 0, data));
  expect(texts).toHaveLength(count);
  const first = vote(1, 1);
  await dispatch(first);
  expect(polls[1].options).toEqual([
    { text: "3. Corner Shop" },
    { text: "0. 取消" },
  ]);
  await dispatch(first);
  await dispatch(vote(1, 0));
  await dispatch(vote(2, 0));
  await dispatch(vote(2, 1));
  await dispatch(vote(2, 0));
  await sms("3");
  expect(polls).toHaveLength(2);
  expect(texts).toHaveLength(count + 2);
  expect(rows("SELECT store FROM shopping_exports")).toEqual([
    { store: "Corner Shop" },
  ]);
  const token = texts.at(-1)!.split("#")[1];
  const data = await (
    await request("/export", JSON.stringify({ token }), {
      "content-type": "application/json",
    })
  ).json();
  expect(data.items.map((i: any) => i.name)).toEqual(["milk"]);
  await sms("export grocery list");
  await sms("1");
  await dispatch(vote(3, 0));
  expect(rows("SELECT * FROM shopping_exports")).toHaveLength(2);
});

it.each([
  "SMS",
  "RCS",
  "",
  "unconfigured",
  "unsupported",
  "rate-limit",
  "downgrade",
  "invalid",
  "reject",
  "network",
])("numbered export still works for %s", async (mode) => {
  const { sms, texts, post, polls: issued, env, first } = pollFixture(mode);
  if (mode === "unconfigured") delete env.LINQ_EXPORT_POLLS;
  const skip = ["SMS", "RCS", ""].includes(mode);
  await sms("export shopping list", skip ? mode : "iMessage");
  expect(texts.at(-1)).toContain("1. Full list by category");
  if (skip || mode === "unconfigured") expect(post).toHaveBeenCalledTimes(1);
  expect(issued).toHaveLength(
    ["invalid", "reject", "network"].includes(mode) ? 1 : 0,
  );
  expect(first("shopping_choices").poll_id).toBeNull();
  await sms("1");
  expect(texts.at(-1)).toContain("https://test.invalid/export#");
});

it("replaced, expired, moved and opted-out poll voters cannot export", async () => {
  const { sms, dispatch, vote, sql, rows } = pollFixture();
  await sms("export shopping list");
  await sms("export shopping list");
  await dispatch(vote(1, 0));
  sql.exec("UPDATE shopping_choices SET expires_at=0");
  await dispatch(vote(2, 0));
  await sms("export shopping list");
  sql.exec(
    "INSERT INTO households(code,created_at) VALUES('FICTION',0); UPDATE members SET household_id=2",
  );
  await dispatch(vote(3, 0));
  await sms("export shopping list");
  await sms("STOP");
  await dispatch(vote(4, 0));
  expect(rows("SELECT * FROM shopping_exports")).toHaveLength(0);
});

it("native arrival menu uses the same single-use claim as a numeric reply", async () => {
  const { sms, dispatch, vote, texts, polls, rows } = pollFixture();
  await sms("need rice");
  await sms("set store rice = TJ's");
  await sms("I'm at Trader Joe’s");
  expect(polls[0].options[0].text).toContain("Claim trip");
  expect(rows("SELECT * FROM shopping_trips")).toHaveLength(0);
  await dispatch(vote(1, 0));
  expect(texts.at(-1)).toContain("You claimed");
  const sent = texts.length;
  await dispatch(vote(1, 1));
  await sms("1");
  expect(texts).toHaveLength(sent);
  expect(rows("SELECT * FROM shopping_trips")).toHaveLength(1);
  expect(rows("SELECT * FROM shopping_exports")).toHaveLength(0);
});

it("counts only served direct Linq senders with the official pseudonym, never messages or family IDs", async () => {
  const { env, request, event, sign, wait, sent } = setup();
  const sender = "+12025550101";
  const key = crypto.randomUUID();
  const endpoint = "https://app.merryshipmas.com/api/v1/public/users";
  const calls: RequestInit[] = [];
  let delivered = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://api.linqapp.com/"))
      return new Response(null, { status: delivered ? 200 : 500 });
    if (url !== endpoint) throw new Error("unexpected endpoint");
    calls.push(init);
    if (calls.length === 1) throw new Error("simulated timeout");
    return new Response(null, { status: calls.length === 2 ? 503 : 204 });
  });
  const post = async (e: unknown) => {
    const body = JSON.stringify(e);
    expect((await request("/webhook", body, sign(body))).status).toBe(200);
    await Promise.all(wait.splice(0));
  };
  const clock = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-12-15T10:00:00Z"));
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    env.MS_INGEST_KEY = key;
    env.MOCK = "true";
    await post(event("need tea", sender));
    delete env.MOCK;
    env.LINQ_API_KEY = crypto.randomUUID();
    const first = event("need milk", sender);
    expect((await request("/webhook", JSON.stringify(first), {})).status).toBe(
      401,
    );
    await post(first);
    await post(first);
    await post(event("采购清单", sender));
    await post(event("hi", "+12025550102"));
    expect(
      sent()
        .map((m) => m.status)
        .sort(),
    ).toEqual(["mock", "sent", "sent", "sent"]);
    expect(calls).toHaveLength(3);
    const digest = createHmac("sha256", key)
      .update("butler-b34b60:linq:" + sender)
      .digest("hex")
      .slice(0, 24);
    expect(calls[0].headers).toEqual({
      "Content-Type": "application/json",
      "X-MS-Ingest-Key": key,
    });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].redirect).toBe("error");
    expect(calls[0].signal).toBeDefined();
    expect(JSON.parse(String(calls[0].body))).toEqual({
      project_id: "butler-b34b60",
      channel: "linq",
      hashed_person_id: "u_" + digest,
    });
    expect(calls[1].body).toBe(calls[0].body);
    expect(calls[2].body).not.toBe(calls[0].body);
    expect(warning.mock.calls).toEqual([
      ["Merry Shipmas user counter unavailable."],
    ]);
    for (const patch of [
      { is_group: true },
      { chat: { id: "group", is_group: true } },
      { is_from_me: true },
      { direction: "outbound" },
      { chat: { id: "unavailable", health_status: { status: "OPTED_OUT" } } },
    ]) {
      const e = event("hi", sender);
      await post({ ...e, data: { ...e.data, ...patch } });
    }
    await post(event("STOP", sender));
    delivered = false;
    await post(event("hi", sender));
    delivered = true;
    delete env.MS_INGEST_KEY;
    await post(event("hi", sender));
    env.MS_INGEST_KEY = key;
    clock.mockReturnValue(Date.parse("2026-12-24T12:00:00Z"));
    await post(event("hi", sender));
    expect(calls).toHaveLength(3);
  } finally {
    warning.mockRestore();
    clock.mockRestore();
  }
});
