import activity from "../src/event-activity.json";
import { TEST_PREVIEW_KEY, fakeGuardNamespace, previewSay, previewSession } from "./preview-helpers";
import { readFileSync } from "node:fs";
import languages from "../src/languages.json";
import copy from "../src/event-copy.json";
import { trialCopy } from "../scripts/trial.mjs";
import { tripShortcut } from "../scripts/event-shortcuts.mjs";
import { it, expect, vi, afterEach } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import { fixture } from "./setup";
import worker from "../src/event";
import { pseudonym } from "../src/sandbox";
import { arriveCommand, issueArriveToken, linkHash, newLinkCode, sealLink } from "../src/arrive-broadcast";
import { durableGuard } from "../src/preview-guard";
import { EventGuard } from "../src/event-guard";
import { eventOrigin } from "../src/event-redirect";
import { Postgres } from "../src/postgres";

let linqRefusesMedia = false;
const osmCalls: string[] = [];
const line = "+12025550100",
  sender = "+12025550101",
  guest = "+12025550102";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(pg = "") {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-15T12:00:00Z"));
  const f = fixture(),
    key = randomBytes(32);
  if (!pg) {
    vi.spyOn(Postgres.prototype, "prepare").mockImplementation((q) =>
      f.env.DB.prepare(
        q.startsWith("SELECT current_database()")
          ? "SELECT 1 AS staging"
          : q.startsWith("BEGIN ")
            ? "BEGIN"
            : q,
      ),
    );
  }
  const messages: string[] = [],
    counts: string[] = [],
    outbox: { chat: string; text: string; media?: string }[] = [];
  const env = {
    ASSETS: f.env.ASSETS,
    SANDBOX_LINE: line,
    SANDBOX_ENABLED: "true",
    HYPERDRIVE: { connectionString: pg || "unused" },
    SANDBOX_MEMBER_KEY: randomBytes(32).toString("hex"),
    SANDBOX_LINQ_WEBHOOK_SECRET: "whsec_" + key.toString("base64"),
    SANDBOX_LINQ_API_KEY: "only-a-fixture",
    MS_INGEST_KEY: "only-a-test",
    PREVIEW_TOKEN_KEY: TEST_PREVIEW_KEY,
    PREVIEW_GUARD: fakeGuardNamespace(),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.startsWith("https://nominatim.openstreetmap.org/search?")) {
        osmCalls.push(url);
        if (new URL(url).searchParams.get("postalcode") === "00000") return Response.json([]);
        if (new URL(url).searchParams.has("postalcode")) return Response.json([{ lat: "37.4067", lon: "-122.0872" }]);
        return Response.json([
          { category: "amenity", lat: "37.40", lon: "-122.09", address: { road: "Fuel Way", city: "Mountain View" } },
          { category: "shop", lat: "37.3700", lon: "-122.0300", address: { house_number: "150", road: "Lawrence Station Road", city: "Sunnyvale", state: "California", postcode: "94086" } },
          { category: "shop", lat: "37.4214", lon: "-122.0960", address: { house_number: "1000", road: "North Rengstorff Avenue", city: "Mountain View", state: "California", postcode: "94043" } },
        ]);
      }
      if (url.endsWith("/capability/check_imessage"))
        return Response.json({ address: sender, available: true });
      if (url.endsWith("/polls")) {
        const options = JSON.parse(String(init.body)).poll.options;
        return Response.json({
          message_id: "poll-one",
          chat_id: "trialchat-" + sender,
          poll: {
            options: options.map((o: any, i: number) => ({
              ...o,
              option_id: "opt" + i,
            })),
          },
        });
      }
      if (url.startsWith("https://api.linqapp.com/api/partner/v3/chats/")) {
        const parts = JSON.parse(String(init.body)).message.parts;
        const text = parts[0].value;
        if (linqRefusesMedia && parts.some((p: any) => p.type === "media"))
          return new Response("unsupported", { status: 422 });
        messages.push(text);
        outbox.push({
          chat: decodeURIComponent(url.split("/chats/")[1].split("/")[0]),
          text,
          media: parts.find((p: any) => p.type === "media")?.url,
        });
      }
      else if (url === "https://app.merryshipmas.com/api/v1/public/users")
        counts.push(String(init.body));
      else throw Error("Disallowed network call");
      return Response.json({});
    }),
  );
  const request = (path: string, body?: string, headers = {}) =>
    worker.fetch(
      new Request(eventOrigin + path, {
        method: body ? "POST" : "GET",
        headers,
        body,
      }),
      env,
    );
  // Linq marks the transport; tests default to iMessage.
  let service: string | undefined = "iMessage";
  const setService = (v: string | undefined) => {
    service = v;
  };
  function event(value: string, from = sender) {
    return {
      event_id: crypto.randomUUID(),
      event_type: "message.received",
      webhook_version: "2026-02-03",
      data: {
        chat: {
          id: "trialchat-" + from,
          is_group: false,
          owner_handle: { handle: line, is_me: true },
        },
        direction: "inbound",
        sender_handle: { handle: from, is_me: false },
        parts: [{ type: "text", value }],
        ...(service === undefined ? {} : { service }),
      },
    };
  }
  const post = (e: unknown, age = 0) => {
    const body = JSON.stringify(e),
      ts = String(Math.floor(Date.now() / 1000) - age),
      id = crypto.randomUUID();
    return request("/linq/event/webhook?version=2026-02-03", body, {
      "webhook-id": id,
      "webhook-timestamp": ts,
      "webhook-signature":
        "v1," +
        createHmac("sha256", key)
          .update(id + "." + ts + "." + body)
          .digest("base64"),
    });
  };
  const say = async (text: string, who = sender) => {
    const n = messages.length;
    expect((await post(event(text, who))).status).toBe(200);
    return messages[n];
  };
  return { ...f, env, request, post, event, say, messages, counts, outbox, setService };
}

it("before activation there is no fabricated traffic and no live or mock SMS path", async () => {
  const { env, request, post, event } = setup();
  env.SANDBOX_ENABLED = "false";
  expect(await (await request("/api/health")).json()).toEqual({
    ok: true,
    smsConfigured: false,
  });
  expect(await (await request("/")).text()).toContain(
    "Auto-replies are still being set up",
  );
  const assigned = env.SANDBOX_LINE;
  env.SANDBOX_LINE = "";
  expect(await (await request("/")).text()).not.toContain("sms:");
  env.SANDBOX_LINE = assigned;
  expect((await post(event("START"))).status).toBe(503);
  expect((await request("/mock/message", "{}")).status).toBe(410);
  expect(await (await request("/api/turns")).json()).toEqual({ turns: [] });
  expect(fetch).not.toHaveBeenCalled();
  env.SANDBOX_ENABLED = "true";
  expect(await (await request("/")).text()).toContain(
    "sms:" + line + "?&amp;body=START",
  );
  vi.mocked(Date.now).mockReturnValue(Date.parse("2027-01-02T08:00:00Z"));
  expect((await post(event("start"))).status).toBe(503);
});
it("isolates browser trials from the signed, counted flow", async () => {
  const { request, rows } = setup();
  const send = (path: string, body?: string) =>
    request(path, body, body ? { "content-type": "application/json" } : {});
  const preview = async (message: unknown) => {
    const { token } = await (await send("/api/brain")).json();
    return send("/api/brain", JSON.stringify({ message, token }));
  };
  const reply = async (message: string, history: string[] = []) =>
    (await previewSay(send, [...history, message], /\p{Script=Han}/u.test(message) ? "zh" : "en")).reply;
  expect(await reply("Shopping list", ["Out of eggs"])).toMatch(/egg/i);
  expect(
    await reply("Shopping list", [
      "Bought 12 eggs and 3 tomatoes",
      "Used 12 eggs",
    ]),
  ).toMatch(/egg/i);
  expect(
    await reply("Shopping list", ["Out of eggs", "Bought 12 eggs"]),
  ).toMatch(/empty/i);
  expect(await reply("采购清单", ["鸡蛋没了"])).toContain("鸡蛋");
  expect(await reply("采购清单")).toContain("空");
  expect((await preview({})).status).toBe(400);
  expect((await preview("a".repeat(4200))).status).toBe(413);
  expect((await preview("a".repeat(201))).status).toBe(413);
  expect(rows("SELECT * FROM members")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});
it("requires a current signature and the subscribed private destination", async () => {
  const { request, rows, event, post } = setup();
  expect((await request("/linq/event/webhook", "{}")).status).toBe(401);
  expect((await post(event("START"), 600)).status).toBe(401);
  for (const patch of [
    { is_group: true },
    { owner_handle: { handle: guest } },
  ]) {
    const e = event("start");
    Object.assign(e.data.chat, patch);
    expect((await post(e)).status).toBe(200);
  }
  const e = event("out of eggs");
  e.data.direction = "outbound";
  await post(e);
  expect(rows("SELECT * FROM events")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});
async function scenario(pg = "") {
  const { say, post, event, request, messages, counts, rows } = setup(pg);
  expect(await say("START")).toContain("Out of eggs");
  expect(await say("鸡蛋没了")).toContain("鸡蛋");
  expect(messages.at(-1)).not.toContain("Instacart");
  expect(await say("Shopping list", guest)).toMatch(/empty/i);
  const invite = await say("邀请码");
  const code = invite.match(/[A-Z2-9]{6}/)?.[0];
  expect(code).toBeTruthy();
  expect(await say("join " + code, guest)).toMatch(/Joined/);
  expect(await say("Shopping list", guest)).toMatch(/egg/i);
  const e = event("Bought 12 eggs", guest);
  const before = messages.length;
  // Fileless SQLite uses one connection. Exercise simultaneous requests
  // against distinct PostgreSQL connections in the integration run.
  const results = pg
    ? await Promise.all([post(e), post(e)])
    : [await post(e), await post(e)];
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(messages.length).toBe(before + 1);
  expect(await say("采购清单")).toContain("空");
  expect(await say("家里还有什么")).toContain("12");
  expect(await say("stop")).toBeUndefined();
  expect(await say("Bought 6 eggs")).toBeUndefined();
  expect(await say("START")).toContain("Out of eggs");
  expect(await say("家里还有什么")).toContain("12");
  if (pg) {
    await say("牛奶没了");
    const link = await say("导出采购清单");
    const token = link.split("#")[1].split("\n")[0];
    const check = async (checked?: string[]) =>
      (
        await request("/checklist", JSON.stringify({ token, checked }), {
          "content-type": "application/json",
        })
      ).json();
    const items = (await check()).items;
    expect(items).toHaveLength(1);
    expect((await check([items[0].id])).items).toEqual([]);
    await say("家里还有什么");
  }
  const turns = await (await request("/api/turns")).json();
  expect(turns.turns).toHaveLength(5);
  expect(turns.turns.at(-1).reply).toContain("pantry");
  expect(counts.length).toEqual(messages.length);
  expect(counts[0]).toEqual(counts[1]);
  expect(counts[0]).not.toEqual(counts[2]);
  const publicData = JSON.stringify([turns, counts]);
  for (const v of [
    sender,
    guest,
    code,
    "鸡蛋",
    "trialchat",
    "Bought 12",
    "only-a-test",
  ])
    expect(publicData).not.toContain(v);
  if (!pg) {
    const logs = JSON.stringify([
      ...rows("select * from members"),
      ...rows("select * from messages"),
    ]);
    expect(logs).not.toContain("1202555");
    expect(logs).not.toContain("trialchat-");
  }
}
it("two signed senders restock together, deduplicate, opt out and leave only safe summaries", () =>
  scenario());
const port = process.env.BUTLER_SANDBOX_LOCAL_PG_PORT;
it.runIf(port)(
  "local PostgreSQL 16 sandbox on the signed Worker entry",
  async () => {
    if (!/^\d{4,5}$/.test(port!))
      throw Error("Expected a local temporary port");
    await scenario(
      "postgresql://butler_app:local-test-only@127.0.0.1:" +
        port +
        "/butler_stage",
    );
  },
  15000,
);

it("rolls back event deduplication with failed pantry writes and never counts a failed send", async () => {
  const { sql, event, post, rows, counts, messages, request } = setup();
  sql.exec(
    "CREATE TRIGGER fail_write BEFORE INSERT ON shopping BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  const e = event("out of eggs");
  expect((await post(e)).status).toBe(503);
  expect(rows("SELECT * FROM events")).toHaveLength(0);
  expect(rows("SELECT * FROM members")).toHaveLength(0);
  expect(messages).toHaveLength(0);
  sql.exec("DROP TRIGGER fail_write");
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response("failed", { status: 503 }),
  );
  expect((await post(e)).status).toBe(200);
  expect(rows("SELECT * FROM shopping")).toHaveLength(1);
  expect(counts).toHaveLength(0);
  expect(await (await request("/api/turns")).json()).toEqual({ turns: [] });
});

it("shows bilingual shortcut scenes without opening the private store APIs", async () => {
  const { request, env, rows } = setup();
  for (const [lang, query, arrive, leave] of [
    ["en", "Shopping list", "Arrive · List", "Leave · Photo"],
    ["zh", "采购清单", "查清单", "离店提醒拍照"],
  ]) {
    const doc = await (await request("/?lang=" + lang)).text();
    const guide = doc
      .split('<section id="shortcuts"')[1]
      .split("</section>")[0];
    expect(guide).toContain(arrive);
    expect(guide).toContain('id="sc-store"');
    expect(guide).toContain('type="search"');
    expect(guide).not.toContain("<select");
    expect(guide).toContain("https://maps.apple.com/");
    expect(guide).not.toContain("<iframe");
    expect(doc).toContain("/manifest.webmanifest");
    expect(guide).toContain(leave);
    expect(guide).toContain('aria-controls="sc-arrive"');
    expect(guide).toContain('aria-controls="sc-leave"');
    expect(guide).toContain(
      `sms:${line}?&amp;body=${encodeURIComponent(query)}`,
    );
    expect(guide).not.toMatch(
      /\/(?:stores|export|arrive)\b|<form|<script|geolocation|type="file"/,
    );
    expect(doc.indexOf('id="shortcuts"')).toBeLessThan(
      doc.indexOf('id="examples"'),
    );
  }
  env.SANDBOX_ENABLED = "false";
  expect(await (await request("/")).text()).not.toContain('class="sc-query"');
  vi.mocked(Date.now).mockReturnValue(Date.parse("2027-01-02T08:00:00Z"));
  env.SANDBOX_ENABLED = "true";
  const expired = await (await request("/?lang=zh")).text();
  expect(expired).not.toContain("sms:");
  expect(expired).not.toContain(line);
  expect(expired).toContain("短信暂不可用");
  expect(rows("SELECT * FROM members")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

it("links the live line to a single contact and refuses expired or inactive files", async () => {
  const { env, request, rows } = setup();
  const url = "/Butler.vcf";
  const vcf = await request(url + "?line=+12025550999");
  expect(vcf.headers.get("Content-Type")).toContain("text/vcard");
  expect(vcf.headers.get("cache-control")).toBe("no-store");
  expect(await vcf.text()).toBe(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:;Butler;;;",
      "FN:Butler",
      "TEL;TYPE=CELL:" + line,
      "END:VCARD",
      "",
    ].join("\r\n"),
  );
  const head = await worker.fetch(
    new Request(eventOrigin + url, { method: "HEAD" }),
    env,
  );
  expect(head.status).toBe(200);
  expect(await head.text()).toBe("");
  expect((await request(url, "{}")).ok).toBe(false);
  expect((await request("/Butler-Arrive-xx.shortcut")).ok).toBe(false);
  for (const path of [url, "/Butler-Arrive-en.shortcut"]) {
    env.SANDBOX_ENABLED = "false";
    expect((await request(path)).status).toBe(410);
    env.SANDBOX_ENABLED = "true";
    env.SANDBOX_LINE = line + "\r\nFN:test";
    expect((await request(path)).status).toBe(410);
    env.SANDBOX_LINE = line;
  }
  vi.mocked(Date.now).mockReturnValue(Date.parse("2027-01-02T08:00:00Z"));
  expect((await request(url)).status).toBe(410);
  expect((await request("/Butler-Leave-zh.shortcut")).status).toBe(410);
  expect(await (await request("/")).text()).not.toMatch(
    /href="[^"]+\.(shortcut|vcf)"/,
  );
  expect(rows("SELECT * FROM members")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(Object.keys(languages))(
  "serves a complete %s trip, files and shopping trial",
  async (lang) => {
    const { env, request, rows } = setup();
    const t = trialCopy(lang);
    env.ASSETS.fetch = async (url: URL) =>
      new Response(readFileSync("sandbox-assets" + url.pathname));
    const doc = await (await request("/?lang=" + lang)).text();
    expect(doc).toContain(
      `<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">`,
    );
    expect(doc.match(/href="\?lang=/g)).toHaveLength(8);
    expect(doc).toContain('href="/Butler.vcf"');
    expect(doc).toContain(
      `sms:${line}?&amp;body=${encodeURIComponent(t.examples.shopping)}`,
    );
    expect(doc).not.toMatch(/undefined|\[object Object\]/);
    for (const arrive of [true, false]) {
      const path =
        "/Butler-" + (arrive ? "Arrive" : "Leave") + "-" + lang + ".shortcut";
      expect(doc).toContain(`href="${path}"`);
      const file = await request(path);
      expect(file.status).toBe(200);
      expect(file.headers.get("content-disposition")).toContain(path.slice(1));
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(bytes.toString("ascii", 0, 4)).toBe("AEA1");
      expect(bytes.equals(readFileSync("sandbox-assets" + path))).toBe(true);
      const actions = tripShortcut(lang, arrive).WFWorkflowActions;
      expect(
        actions.map((a) => a.WFWorkflowActionIdentifier.split(".").pop()),
      ).toEqual(arrive ? ["url", "openurl"] : ["notification"]);
      expect(JSON.stringify(actions)).toContain(
        arrive
          ? eventOrigin + "/?lang=" + lang + "#at-store"
          : copy[lang].reminder,
      );
    }
    const session = await previewSession(
      (path, body) => request(path, body, body ? { "content-type": "application/json" } : {}),
      lang,
    );
    const say = async (message: string) => (await session(message)).reply;
    const examples = Array.from(
      doc
        .split('<div id="examples">')[1]
        .split("</div>")[0]
        .matchAll(/<button>([^<]+)<\/button>/g),
      (m) => m[1],
    );
    expect(examples).toHaveLength(5);
    expect(await say(examples[0])).toContain("12");
    expect(await say(examples[1])).toContain(t.names[0]);
    expect(await say(examples[2])).toBe(t.list_head + " " + t.names[0]);
    expect(await say(examples[3])).toContain("+6");
    expect(await say(examples[4])).toContain(t.names[0] + " × 6");
    expect(await say(examples[2])).toBe(t.list_empty);
    expect(rows("SELECT * FROM members")).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(Object.keys(languages))(
  "recognizes the %s SMS draft through the mock webhook",
  async (lang) => {
    const { say, request } = setup();
    await say(trialCopy(lang).examples.shopping);
    const { turns } = await (await request("/api/turns")).json();
    expect(turns[0]?.user).toBe("Asked for the list");
    const localized = await (await request("/api/turns?lang=" + lang)).json();
    expect(localized.turns[0].reply).toBe(activity[lang].shopping[1]);
  },
);

it("exports from the event line, accepts a vote once and revokes private access on STOP", async () => {
  const { say, request, post, event, messages, rows } = setup();
  await say("鸡蛋没了");
  const msg = event("导出采购清单");
  Object.assign(msg.data, { service: "iMessage" });
  expect((await post(msg)).status).toBe(200);
  const answer = messages.at(-1)!;
  expect(answer).toContain("按商店");
  const token = answer.match(/checklist#([\w-]{43})/)![1];
  const read = (checked?: string[]) =>
    request("/checklist", JSON.stringify({ token, checked }), {
      "content-type": "application/json",
    });
  const list = await (await read()).json();
  expect(list.items[0].title).toContain("鸡蛋");
  const vote = {
    ...msg,
    event_id: crypto.randomUUID(),
    event_type: "poll.vote.added",
    data: {
      ...msg.data,
      chat: { ...msg.data.chat, owner_handle: null },
      message_id: "poll-one",
      option_id: "opt0",
    },
  };
  const n = messages.length;
  await post({
    ...vote,
    event_id: crypto.randomUUID(),
    data: { ...vote.data, chat: { ...vote.data.chat, id: "wrong" } },
  });
  expect(messages).toHaveLength(n);
  await post(vote);
  await post({ ...vote, event_id: crypto.randomUUID() });
  expect(messages).toHaveLength(n + 1);
  expect(messages.at(-1)).toContain("/checklist#");
  await say("牛奶没了", guest);
  const foreign = rows("SELECT export_id FROM shopping WHERE key='milk'")[0]
    .export_id;
  expect(
    (await (await read([foreign, list.items[0].id])).json()).items,
  ).toEqual([]);
  expect(await say("采购清单", guest)).toContain("牛奶");
  await say("STOP");
  await say("START");
  expect((await read()).status).toBe(410);
});
it("shows a local interactive demo and supports number replies without polls", async () => {
  const { request, say } = setup();
  const page = await (await request("/?lang=zh")).text();
  expect(page).toContain('type="checkbox"');
  expect(page).toContain(encodeURIComponent("导出采购清单"));
  expect(await say("Export shopping list")).toContain("/checklist#");
  expect(await say("1")).toContain("/checklist#");
  expect(await say("1")).toBeUndefined();
});

it("checks store scope again when an item moves and rejects expired sync", async () => {
  const { say, request } = setup();
  await say("鸡蛋没了");
  await say("设置商店 鸡蛋 = A");
  const link = await say("按商店导出采购清单：A");
  const token = link.split("#")[1];
  const sync = (checked?: string[]) =>
    request("/checklist", JSON.stringify({ token, checked }), {
      "content-type": "application/json",
    });
  const id = (await (await sync()).json()).items[0].id;
  await say("设置商店 鸡蛋 = B");
  expect((await (await sync([id])).json()).items).toEqual([]);
  expect(await say("采购清单")).toContain("鸡蛋");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 601000);
  expect((await sync([id])).status).toBe(410);
});

const hit = (env: any, path: string, method = "GET", body?: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(eventOrigin + path, { method, body, headers }), env);
// Links are no longer handed out by text; members who already have one keep it.
async function legacyLink(env: any, who: string, name?: string) {
  const handle = await pseudonym(env.SANDBOX_MEMBER_KEY, who);
  const code = newLinkCode();
  await durableGuard(env.PREVIEW_GUARD).call({
    op: "link-set",
    handle,
    hash: await linkHash(env.SANDBOX_MEMBER_KEY, code),
    sealed: await sealLink(env.SANDBOX_MEMBER_KEY, code),
    name,
  });
  return code;
}

const SIGNER = "signer-key-".padEnd(48, "x");
const signerCall = (env: any, path: string, method = "GET", body?: BodyInit) =>
  worker.fetch(new Request(eventOrigin + path, { method, body, headers: { authorization: "Bearer " + SIGNER } }), env);

it("sets up a personal arrival Shortcut by text and delivers the Mac-signed file", async () => {
  const { say, outbox, env } = setup();
  env.SIGNER_KEY = SIGNER;
  await say("START");
  // The signer has not checked in yet: the answer is refused without a key.
  expect((await worker.fetch(new Request(eventOrigin + "/signer/jobs"), env)).status).toBe(401);
  expect((await signerCall(env, "/signer/jobs")).status).toBe(200);
  // Name, brand, zip, store.
  expect(await say("到店设置")).toMatch(/^到店通知设置.*怎么称呼你/);
  expect(await say("我是 V")).toMatch(/^V，你常去哪家超市？回编号：1 Costco/);
  expect(await say("1")).toMatch(/^Costco 那家店附近的邮编/);
  expect(await say("9404")).toMatch(/5 位数字/);
  osmCalls.length = 0;
  const options = await say("94043");
  expect(osmCalls).toHaveLength(2);
  expect(osmCalls.every((u) => !u.includes("V") || !/name|handle|phone/i.test(u))).toBe(true);
  expect(options).toMatch(/^回编号确认是哪一家：\n1\) Costco · 1000 North Rengstorff Avenue, Mountain View, California 94043（约 1\.\d km）\n2\) Costco · 150 Lawrence/);
  expect(options).not.toMatch(/Fuel/);
  expect(await say("1")).toMatch(/^好的：Costco · 1000 North Rengstorff Avenue.*正在生成你的专属快捷指令/);
  // The Mac takes the job: name, store and coordinates, no phone or chat.
  const taken = await (await signerCall(env, "/signer/jobs")).json();
  expect(taken.line).toBe("+12025550100");
  expect(taken.jobs).toHaveLength(1);
  const job = taken.jobs[0];
  expect(job).toMatchObject({ lang: "zh", name: "V", place: { brand: "Costco", area: "Mountain View", lat: 37.4214, lon: -122.096 } });
  expect(JSON.stringify(taken)).not.toMatch(/trialchat|\+12025550101|shipmas:/);
  // A taken job is not handed out again right away.
  expect((await (await signerCall(env, "/signer/jobs")).json()).jobs).toHaveLength(0);
  // Upload the signed file: the member gets it in the chat.
  expect((await signerCall(env, "/signer/jobs/" + job.id, "POST", "not a shortcut".repeat(10))).status).toBe(400);
  const signed = new Uint8Array(300);
  signed.set([65, 69, 65, 49]);
  const n = outbox.length;
  expect((await signerCall(env, "/signer/jobs/" + job.id, "POST", signed)).status).toBe(200);
  const sent = outbox.slice(n);
  expect(sent).toHaveLength(1);
  expect(sent[0].chat).toBe("trialchat-" + sender);
  expect(sent[0].text).toMatch(/^这是你的专属「Butler 到店通知」.*位置填「1000 North Rengstorff Avenue/);
  const file = sent[0].media!;
  expect(file).toMatch(/^https:\/\/butler\.vvtao\.app\/s\/[0-9A-Za-z]{24}\.shortcut$/);
  const got = await worker.fetch(new Request(file), env);
  expect(got.status).toBe(200);
  expect(got.headers.get("x-robots-tag")).toMatch(/noindex/);
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(signed);
  // The job is done; the file link expires after a day.
  expect((await signerCall(env, "/signer/jobs/" + job.id, "POST", signed)).status).toBe(404);
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-16T12:00:01Z"));
  expect((await worker.fetch(new Request(file), env)).status).toBe(404);
  // "resend shortcut" signs again for the saved store without asking.
  await signerCall(env, "/signer/jobs");
  expect(await say("重发快捷指令")).toMatch(/^好的：Costco · 1000 North Rengstorff Avenue/);
  expect((await (await signerCall(env, "/signer/jobs")).json()).jobs).toHaveLength(1);
});

it("lets a member cancel or leave the setup, and retries a failed signing once more before the general Shortcut", async () => {
  const { say, outbox, env } = setup();
  env.SIGNER_KEY = SIGNER;
  // Map lookups share one slot per second; move the clock past it.
  let clock = Date.parse("2026-12-15T12:00:00Z");
  const tick = () => vi.mocked(Date.now).mockReturnValue((clock += 5000));
  await say("START");
  await signerCall(env, "/signer/jobs");
  expect(await say("到店设置 V")).toMatch(/^V，你常去哪家超市/);
  expect(await say("取消")).toBe("已退出到店设置。");
  expect((await say("1")) ?? "").not.toMatch(/邮编/);
  // A normal grocery text ends an unfinished setup and is handled as usual.
  await say("arrival setup V");
  expect(await say("out of eggs")).toMatch(/eggs/i);
  expect((await say("2")) ?? "").not.toMatch(/zip code/);
  // No store near the zip: back to choosing the store.
  await say("arrival setup V");
  await say("Whole Foods");
  tick();
  expect(await say("00000")).toMatch(/^I couldn't find a Whole Foods near 00000/);
  await say("99 Ranch");
  tick();
  await say("94043");
  expect(await say("0")).toMatch(/which store/);
  await say("Costco");
  tick();
  await say("94043");
  await say("2");
  // Signing fails three times: the general Shortcut goes out instead.
  for (let i = 0; i < 3; i++) {
    if (i) vi.mocked(Date.now).mockReturnValue((clock += 2.1 * 60 * 1000));
    const { jobs } = await (await signerCall(env, "/signer/jobs")).json();
    expect(jobs).toHaveLength(1);
    const n = outbox.length;
    expect((await signerCall(env, "/signer/jobs/" + jobs[0].id + "/fail", "POST")).status).toBe(200);
    if (i < 2) expect(outbox.length).toBe(n);
    else expect(outbox.slice(n)[0]).toMatchObject({ media: "https://butler.vvtao.app/Butler-Notify-en.shortcut" });
  }
});

it("sends the general Shortcut when the signer is offline, with a link if Linq refuses the file", async () => {
  const { say, outbox, env } = setup();
  await say("START");
  await say("arrival setup V");
  await say("1");
  await say("94043");
  linqRefusesMedia = true;
  try {
    await say("1");
  } finally {
    linqRefusesMedia = false;
  }
  const last = outbox[outbox.length - 1];
  expect(last.media).toBeUndefined();
  expect(last.text).toMatch(/offline, so here's the general one[\s\S]*\nhttps:\/\/butler\.vvtao\.app\/Butler-Notify-en\.shortcut$/);
  // With Linq accepting files, the general Shortcut is attached.
  env.SIGNER_KEY = SIGNER;
  await say("resend shortcut");
  expect(outbox[outbox.length - 1].media).toBe("https://butler.vvtao.app/Butler-Notify-en.shortcut");
});

it("broadcasts an arrival texted by the Shortcut and collects the family's replies for 30 minutes", async () => {
  const { say, outbox, env } = setup();
  const third = "+12025550103";
  await say("START");
  await say("START", guest);
  await say("START", third);
  const code = (await say("invite")).match(/[A-Z2-9]{6}/)?.[0];
  expect(await say("join " + code, guest)).toMatch(/Joined/);
  expect(await say("join " + code, third)).toMatch(/Joined/);
  await say("STOP", third);
  await say("arrive key Mom");
  await say("取消");
  await say("到店设置 爸爸", guest);
  await say("out of eggs", guest);
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-15T12:20:00Z"));
  const before = outbox.length;
  const replyTo = async (text: string, who = sender) => {
    const n = outbox.length;
    await say(text, who);
    return outbox.slice(n).filter((m) => m.chat === "trialchat-" + who).at(-1)?.text;
  };
  expect(await replyTo("📍 Arrived at Costco")).toBe("Told 1 family member(s).");
  const broadcast = outbox.slice(before).filter((m) => m.chat !== "trialchat-" + sender);
  expect(broadcast).toHaveLength(1);
  expect(broadcast[0].chat).toBe("trialchat-" + guest);
  expect(broadcast[0].text).toMatch(/^Mom is at Costco\. Reply with anything/);
  expect(broadcast[0].text).toMatch(/eggs/);
  // One broadcast per household per quarter hour.
  expect(await replyTo("📍 Arrived at Costco")).toBe("You told the family about this store in the last 15 minutes.");
  // A family reply goes on the list and the shopper gets the update.
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-15T12:23:00Z"));
  const mark = outbox.length;
  await say("need bread", guest);
  const update = outbox.slice(mark).find((m) => m.chat === "trialchat-" + sender);
  expect(update?.text).toMatch(/^爸爸 just added to the list\./);
  expect(update?.text).toMatch(/bread \(from 爸爸\)/);
  expect(update?.text).not.toMatch(/eggs \(from/);
  // A bare item name in reply to the broadcast also goes on the list.
  const bare = outbox.length;
  await say("bananas", guest);
  expect(outbox.slice(bare).find((m) => m.chat === "trialchat-" + sender)?.text).toMatch(/banana[s]? \(from 爸爸\)/);
  // The shopper's own texts do not echo back to them.
  const own = outbox.length;
  await say("need milk");
  expect(outbox.slice(own).filter((m) => m.chat === "trialchat-" + sender)).toHaveLength(1);
  // After 30 minutes replies no longer reach the shopper.
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-15T12:51:00Z"));
  const late = outbox.length;
  await say("need apples", guest);
  expect(outbox.slice(late).filter((m) => m.chat === "trialchat-" + sender)).toHaveLength(0);
  // Broadcasts count against the daily cap; with no store name a default is used.
  // Broadcasts have their own daily cap, apart from model calls.
  env.ARRIVE_DAILY = "0";
  expect(await replyTo("📍 到店了", guest)).toBe("现在发不出去，请稍后再试。");
  env.ARRIVE_DAILY = "200";
  env.PREVIEW_LLM_DAILY = "0";
  const plain = outbox.length;
  expect(await replyTo("📍 到 Trader Joe's 了", guest)).toBe("已通知 1 位家人。");
  expect(outbox.slice(plain).find((m) => m.chat === "trialchat-" + sender)?.text).toMatch(/^爸爸 is at Trader Joe's\./);
  env.PREVIEW_LLM_DAILY = "300";
});

it("reads the Shortcut's arrival texts", () => {
  expect(arriveCommand("📍 到店了")).toEqual({ kind: "arrived", store: undefined });
  expect(arriveCommand("📍 Arrived")).toEqual({ kind: "arrived", store: undefined });
  expect(arriveCommand("📍 到 Costco 了")).toEqual({ kind: "arrived", store: "Costco" });
  expect(arriveCommand("📍 Arrived at Whole Foods.")).toEqual({ kind: "arrived", store: "Whole Foods" });
  expect(arriveCommand("📍 Safeway")).toEqual({ kind: "arrived", store: "Safeway" });
  expect(arriveCommand("📍 V 到 Costco（Mountain View店）了")).toEqual({ kind: "arrived", store: "Costco（Mountain View店）", name: "V" });
  expect(arriveCommand("📍 V arrived at Costco (Mountain View)")).toEqual({ kind: "arrived", store: "Costco (Mountain View)", name: "V" });
  expect(arriveCommand("我到 Trader Joe’s 了")).toBeUndefined();
  expect(arriveCommand("到店设置 妈妈")).toEqual({ kind: "setup", name: "妈妈" });
  expect(arriveCommand("重发快捷指令")).toEqual({ kind: "setup", force: true });
});

it("keeps existing arrival links working, privately and rate-limited", async () => {
  const { say, env, outbox } = setup();
  await say("START");
  const code = (await say("invite")).match(/[A-Z2-9]{6}/)?.[0];
  await say("join " + code, guest);
  const link = await legacyLink(env, sender, "妈妈");
  const res = await hit(env, "/a/" + link, "GET", undefined, { "accept-language": "zh-CN,zh;q=0.9" });
  expect(res.status).toBe(200);
  expect(res.headers.get("x-robots-tag")).toMatch(/noindex/);
  const html = await res.text();
  expect(html).toContain("你是 <b>妈妈</b>");
  expect(html).not.toMatch(/a1\.[\w-]+\.[\w-]+/);
  const before = outbox.length;
  const test = await hit(env, "/a/" + link + "/test", "POST");
  expect(await test.json()).toMatchObject({ ok: true, test: true, notified: 0 });
  expect(outbox.length).toBe(before);
  const from = (ip: string) => ({ "cf-connecting-ip": ip });
  for (let i = 0; i < 10; i++)
    expect((await hit(env, "/a/" + "Z".repeat(11) + i, "GET", undefined, from("198.51.100.7"))).status).toBe(404);
  expect((await hit(env, "/a/" + link, "GET", undefined, from("198.51.100.7"))).status).toBe(429);
  // Revoking cancels the link at once.
  await say("revoke arrive key");
  expect((await hit(env, "/a/" + link)).status).toBe(404);
});

it("keeps old signed keys working until the member moves to the Shortcut", async () => {
  const { say, request, outbox, env } = setup();
  await say("START");
  const handle = await pseudonym(env.SANDBOX_MEMBER_KEY, sender);
  const key = await issueArriveToken(env.SANDBOX_MEMBER_KEY, handle, 0);
  const arrive = () =>
    request("/api/arrive", JSON.stringify({ token: key, store: "Costco" }), { "content-type": "application/json" });
  const before = outbox.length;
  const res = await arrive();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, notified: 0, waiting: 0 });
  expect(outbox.length).toBe(before);
  // Getting the Shortcut cancels the old key, so a key seen in a screenshot dies.
  await say("arrival setup V");
  await say("1");
  await say("94043");
  await say("1");
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-15T12:20:00Z"));
  expect((await arrive()).status).toBe(401);
});

it("rotates private Shortcut tokens, rejects location fields and reaches family who have texted, not only after START", async () => {
  const { say, request, outbox } = setup();
  await say("START");
  const code = (await say("invite")).match(/[A-Z2-9]{6}/)?.[0];
  await say("join " + code, guest);
  const old = await say("arrival token Mom");
  const key = await say("arrival token Mom");
  expect(key).toMatch(/^a1\./);
  const post = (token: string, extra = {}) =>
    request("/api/arrive", JSON.stringify({ store: "Costco", ...extra }),
      { "content-type": "application/json", authorization: "Bearer " + token });
  expect((await post(old)).status).toBe(401);
  expect((await post(key, { lat: 42 })).status).toBe(400);
  expect((await post(key, { store: "37.7,-122.4" })).status).toBe(400);
  // The guest joined by text, so Linq can reach them; START is not needed.
  expect(await (await post(key)).json()).toMatchObject({ notified: 1, waiting: 0 });
  expect(outbox.at(-1)?.text).toMatch(/Mom is at Costco/);
  expect((await post(key)).status).toBe(429);
  await say("revoke arrive key");
  expect((await post(key)).status).toBe(401);
});

it("texts the general Shortcut when the signer never finishes, and deletes expired files", async () => {
  const { say, outbox, env } = setup();
  const ns: any = fakeGuardNamespace((ctx) => new EventGuard(ctx, env as any));
  env.PREVIEW_GUARD = ns;
  env.SIGNER_KEY = SIGNER;
  await say("START");
  await signerCall(env, "/signer/jobs");
  expect(await say("到店设置 V Costco 94043")).toMatch(/^回编号确认是哪一家/);
  expect(await say("1")).toMatch(/一般半分钟，最多几分钟；没收到就回「重发快捷指令」。文件要经 Apple 的签名服务校验/);
  expect(ns.store.get("__alarm")).toBe(Date.now() + 6 * 60 * 1000);
  // The Mac takes the job and goes quiet.
  expect((await (await signerCall(env, "/signer/jobs")).json()).jobs).toHaveLength(1);
  vi.mocked(Date.now).mockReturnValue(Date.now() + 6 * 60 * 1000 + 1);
  const n = outbox.length;
  await ns.instance.alarm();
  expect(outbox.slice(n)).toHaveLength(1);
  expect(outbox.slice(n)[0]).toMatchObject({
    chat: "trialchat-" + sender,
    media: "https://butler.vvtao.app/Butler-Notify-zh.shortcut",
  });
  expect(outbox.slice(n)[0].text).toMatch(/先发通用版/);
  // Signed files are deleted, not just unlinked, once they expire.
  await signerCall(env, "/signer/jobs");
  await say("重发快捷指令");
  const { jobs } = await (await signerCall(env, "/signer/jobs")).json();
  const signed = new Uint8Array(300);
  signed.set([65, 69, 65, 49]);
  await signerCall(env, "/signer/jobs/" + jobs[0].id, "POST", signed);
  const file = [...ns.store.keys()].find((k: string) => k.startsWith("file:"));
  expect(file).toBeTruthy();
  vi.mocked(Date.now).mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
  await ns.instance.alarm();
  await signerCall(env, "/signer/jobs");
  await say("重发快捷指令");
  const again = (await (await signerCall(env, "/signer/jobs")).json()).jobs[0];
  await signerCall(env, "/signer/jobs/" + again.id, "POST", signed);
  expect(ns.store.has(file)).toBe(false);
});

it("sets up in one text, searches an address when no store is found, and says when a grocery text ends setup", async () => {
  const { say, outbox } = setup();
  await say("START");
  expect(await say("我是 V")).not.toMatch(/邮编/);
  // One text with name, store and zip code goes straight to the choices.
  const options = await say("到店设置 V Costco 94043");
  expect(options).toMatch(/^回编号确认是哪一家：\n1\) Costco · 1000 North Rengstorff/);
  expect(options).toMatch(/地址来自 OpenStreetMap/);
  await say("取消");
  // The name step also takes everything at once.
  vi.mocked(Date.now).mockReturnValue(Date.now() + 5000);
  await say("arrival setup");
  expect(await say("I'm Robin, Trader Joe's 94043")).toMatch(/^Which one\? Reply with its number:\n1\) Trader Joe's/);
  await say("quit setup");
  // A brand number and zip code without a name keep the name already saved.
  vi.mocked(Date.now).mockReturnValue(Date.now() + 5000);
  expect(await say("arrival setup 3 94043")).toMatch(/^Which one\? Reply with its number:\n1\) Safeway/);
  await say("quit setup");
  // No store near the zip code: send an address instead.
  vi.mocked(Date.now).mockReturnValue(Date.now() + 5000);
  expect(await say("arrival setup Whole Foods 00000")).toMatch(/^I couldn't find a Whole Foods near 00000\. Send the store's address/);
  vi.mocked(Date.now).mockReturnValue(Date.now() + 5000);
  const searched = await say("Whole Foods Mountain View");
  expect(searched).toMatch(/^Which one\? Reply with its number:\n1\) Whole Foods · 150 Lawrence Station Road/);
  expect(searched).toMatch(/Addresses from OpenStreetMap/);
  // A grocery text ends the setup, and the reply says so.
  expect(await say("out of eggs")).toMatch(/^\(Arrival setup stopped\.\)\n/);
  expect(outbox.at(-1)?.media).toBeUndefined();
});

it("lets two family members shop at once and ignores small talk in the reply window", async () => {
  const { say, outbox } = setup();
  const third = "+12025550103";
  await say("START");
  const code = (await say("invite")).match(/[A-Z2-9]{6}/)?.[0];
  await say("join " + code, guest);
  await say("join " + code, third);
  const told = (who: string, n: number) => outbox.slice(n).filter((m) => m.chat === "trialchat-" + who).map((m) => m.text);
  let n = outbox.length;
  await say("📍 Mom arrived at Costco");
  await say("📍 Dad arrived at Safeway", guest);
  expect(told(third, n)).toEqual([expect.stringMatching(/^Mom is at Costco/), expect.stringMatching(/^Dad is at Safeway/)]);
  // The same person at the same store is told once per quarter hour.
  n = outbox.length;
  await say("📍 Mom arrived at Costco");
  expect(told(third, n)).toHaveLength(0);
  // "thanks" or "👍" is not a request; "milk" reaches both shoppers.
  for (const chat of ["thanks", "👍", "好的"]) {
    n = outbox.length;
    await say(chat, third);
    expect(told(sender, n).concat(told(guest, n))).toHaveLength(0);
  }
  n = outbox.length;
  await say("milk", third);
  expect(told(sender, n)).toEqual([expect.stringMatching(/milk \(from /)]);
  expect(told(guest, n)).toEqual([expect.stringMatching(/milk \(from /)]);
});

it("offers Shortcuts only over iMessage; SMS, RCS or an unknown channel get plain text", async () => {
  for (const service of ["iMessage", "SMS", "RCS", undefined]) {
    const { say, outbox, setService } = setup();
    setService(service);
    const welcome = await say("START");
    const setupReply = await say("到店设置 V Costco 94043");
    const token = await say("arrival token Mom");
    if (service === "iMessage") {
      expect(welcome).toMatch(/On iPhone\? Text “arrival setup”/);
      expect(setupReply).toMatch(/^回编号确认是哪一家/);
      expect(token).toMatch(/^a1\./);
    } else {
      expect(welcome).not.toMatch(/arrival setup|到店设置|Shortcut|快捷指令/);
      expect(setupReply).toMatch(/^到店通知要用 iPhone 的 iMessage/);
      expect(token).toMatch(/plain SMS, so no file is sent/);
      expect(outbox.some((m) => m.media)).toBe(false);
      // A manual "📍" text still works without any Shortcut.
      expect(await say("📍 到 Costco 了")).toMatch(/^已通知|^没有家人能收到/);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
