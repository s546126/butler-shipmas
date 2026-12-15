import { it, expect, vi, afterEach } from "vitest";
import worker from "../src/event";
import { eventOrigin } from "../src/event-redirect";
import { issueToken, readToken, TOKEN_TTL_MS } from "../src/preview-token";
import { memoryGuard, LIMITS } from "../src/preview-guard";
import { preview, simulate } from "../src/sandbox-page";
import { resolveIntent } from "../src/parser";
import { understandWithModels } from "../src/sandbox";
import { TEST_PREVIEW_KEY, fakeGuardNamespace, previewSession } from "./preview-helpers";

afterEach(() => vi.unstubAllGlobals());

// A stand-in for Workers AI that answers like the model chain would.
function fakeAi(prediction: object) {
  return {
    run: vi.fn(async () => ({
      choices: [{ message: { content: JSON.stringify(prediction) } }],
    })),
  };
}

const AG_KEY = "test-only-ag-key-should-never-leave";
const AG_URL = "https://ag.example.invalid";

function makeEnv(extra: Record<string, unknown> = {}) {
  return {
    ASSETS: { fetch: async () => new Response("trial script") },
    PREVIEW_TOKEN_KEY: TEST_PREVIEW_KEY,
    PREVIEW_GUARD: fakeGuardNamespace(),
    ...extra,
  };
}
const call = (env: object, path: string, body?: string, ip = "198.51.100.7") =>
  worker.fetch(
    new Request(eventOrigin + path, {
      method: body ? "POST" : "GET",
      body,
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    }),
    env as any,
  );
const post = (env: object, body: object, ip?: string) =>
  call(env, "/api/brain", JSON.stringify(body), ip);

it("signs tokens and rejects tampered, expired or foreign ones", async () => {
  const now = Date.now();
  const token = await issueToken(TEST_PREVIEW_KEY, undefined, now);
  const claims = await readToken(TEST_PREVIEW_KEY, token, now);
  expect(claims?.exp).toBe(now + TOKEN_TTL_MS);
  expect(await readToken(TEST_PREVIEW_KEY, token, now + TOKEN_TTL_MS + 1)).toBeUndefined();
  expect(await readToken("another-secret-".padEnd(48, "y"), token, now)).toBeUndefined();
  const [v, body, sig] = token.split(".");
  const flipped = body.slice(0, -2) + (body.at(-2) === "A" ? "B" : "A") + body.at(-1);
  expect(await readToken(TEST_PREVIEW_KEY, [v, flipped, sig].join("."), now)).toBeUndefined();
  expect(await readToken(TEST_PREVIEW_KEY, undefined, now)).toBeUndefined();
  expect(await readToken(TEST_PREVIEW_KEY, "v1.e30.e30", now)).toBeUndefined();
});

it("rejects missing, expired and replayed tokens and overlong input", async () => {
  const env = makeEnv();
  expect((await post(env, { message: "Shopping list" })).status).toBe(401);
  const stale = await issueToken(TEST_PREVIEW_KEY, undefined, Date.now() - TOKEN_TTL_MS - 1000);
  expect((await post(env, { message: "Shopping list", token: stale })).status).toBe(401);
  const { token } = await (await call(env, "/api/brain")).json();
  const first = await post(env, { message: "Shopping list", token, lang: "en" });
  expect(first.status).toBe(200);
  const replay = await post(env, { message: "Shopping list", token, lang: "en" });
  expect(replay.status).toBe(409);
  const next = (await first.json()).token;
  expect(next).not.toBe(token);
  expect((await post(env, { message: "x".repeat(201), token: next })).status).toBe(413);
  // The rejected long message did not spend the token.
  expect((await post(env, { message: "x".repeat(200), token: next, lang: "en" })).status).toBe(200);
  // Empty input is refused before the token is spent; the spent one replays.
  expect((await post(env, { message: "   ", token: next })).status).toBe(400);
  expect((await post(env, { message: "Shopping list", token: next, lang: "en" })).status).toBe(409);
  // Without its secret or guard the preview fails closed.
  const off = makeEnv({ PREVIEW_TOKEN_KEY: undefined });
  expect((await call(off, "/api/brain")).status).toBe(503);
  expect((await post(off, { message: "Shopping list", token })).status).toBe(503);
});

it("rate-limits each session and each address", async () => {
  const guard = memoryGuard();
  const deps = { secret: TEST_PREVIEW_KEY, guard, ip: "192.0.2.1" };
  let token = await issueToken(TEST_PREVIEW_KEY);
  const statuses: number[] = [];
  for (let i = 0; i < LIMITS.perSessionPerMinute + 2; i++) {
    const res = await preview(
      new Request("https://x/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Shopping list", token, lang: "en" }),
      }),
      deps,
    );
    statuses.push(res.status);
    if (res.ok) token = (await res.json()).token;
  }
  expect(statuses.slice(0, LIMITS.perSessionPerMinute).every((s) => s === 200)).toBe(true);
  expect(statuses.at(-1)).toBe(429);
  // Fresh sessions from one address stop at the per-address limit.
  const seen: number[] = [];
  for (let i = 0; i < LIMITS.perIpPerMinute; i++) {
    const res = await preview(
      new Request("https://x/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Shopping list", token: await issueToken(TEST_PREVIEW_KEY), lang: "en" }),
      }),
      deps,
    );
    seen.push(res.status);
  }
  expect(seen).toContain(429);
});

it("reads the testers' own sentences through the model chain", async () => {
  // @duc-108 and @swiftbotlabs, read by the model tier rather than the rules.
  const cases = [
    {
      text: "买了2盒牛奶和一袋大米",
      prediction: {
        intent: "add_stock",
        language: "zh",
        items: [
          { name: "牛奶", qty: 2, unit: "盒" },
          { name: "大米", qty: 1, unit: "袋" },
        ],
      },
      locale: "zh" as const,
      expected: /牛奶 \+2 · 大米 \+1/,
    },
    {
      text: "we are out of milk and need bread",
      prediction: {
        intent: "out_of",
        language: "en",
        items: [
          { name: "milk", qty: null, unit: null },
          { name: "bread", qty: null, unit: null },
        ],
      },
      locale: "en" as const,
      expected: /To buy: milk · bread$/,
    },
  ];
  for (const c of cases) {
    const AI = fakeAi(c.prediction);
    const { parsed, source } = await resolveIntent(c.text, { AI } as any, "workers");
    expect(source).toBe("workers");
    expect(AI.run).toHaveBeenCalledTimes(1);
    const sim = simulate(c.locale, [], c.text, {
      intent: parsed.intent,
      items: parsed.items.map((i) => ({ key: i.key, name: i.name, qty: i.qty })),
    });
    expect(sim.understood).toBe(true);
    expect(sim.reply).toMatch(c.expected);
  }
});

it("sends free-form messages through the model chain within a daily budget and leaks nothing", async () => {
  const AI = fakeAi({
    intent: "add_stock",
    language: "en",
    items: [{ name: "oat milk", qty: 2, unit: "cartons" }],
  });
  const env = makeEnv({
    AI,
    AG_API_KEY: AG_KEY,
    AG_BASE_URL: AG_URL,
    PREVIEW_LLM_DAILY: "1",
  });
  // The AG tier is configured but unreachable here; it must fail quietly.
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
  const page = await (await call(env, "/?lang=en")).text();
  const token = page.match(/data-token="([^"]+)"/)?.[1];
  expect(token).toMatch(/^v1\./);
  const say = await previewSession((path, body) => call(env, path, body), "en");
  // The rules read the examples; no model call.
  expect((await say("Bought 12 eggs and 3 tomatoes")).reply).toMatch(/eggs \+12/);
  expect(AI.run).not.toHaveBeenCalled();
  // A sentence the rules cannot read goes to the chain.
  const odd = "grabbed two cartons of oat milk on the way home";
  const answer = await say(odd);
  expect(AI.run).toHaveBeenCalledTimes(1);
  expect(answer.understood).toBe(true);
  // The catalog files oat milk under milk, as SMS replies do.
  expect(answer.reply).toMatch(/milk \+2/);
  expect(answer.reply).not.toMatch(/way home/);
  expect(answer.home).toMatch(/milk × 2/);
  expect(answer.list).toBeTypeOf("string");
  // The stored model reading replays without another model call.
  expect((await say("What do we have?")).reply).toMatch(/milk × 2/);
  expect(AI.run).toHaveBeenCalledTimes(1);
  // With the day's budget spent the rules answer alone, without a model call.
  const second = await say("picked up a couple of bananas too");
  expect(AI.run).toHaveBeenCalledTimes(1);
  expect(second.status).toBe(200);
  const everything = page + JSON.stringify([answer, second]);
  for (const secret of [TEST_PREVIEW_KEY, AG_KEY, AG_URL, "ag.example", "tokenfactory", "nebius", "qwen", "claude", "gemini", "workers"])
    expect(everything.toLowerCase()).not.toContain(secret.toLowerCase());
});

it("starts a clean session on reset and shows the state with every reply", async () => {
  const env = makeEnv();
  const say = await previewSession((path, body) => call(env, path, body), "en");
  const a = await say("Out of eggs");
  expect(a.list).toMatch(/eggs/);
  expect(a.home).toBeTypeOf("string");
  const fresh = await (await post(env, { reset: true, token: a.token, lang: "en" })).json();
  expect(fresh.ok).toBe(true);
  expect(fresh.list).not.toMatch(/eggs/);
  const after = await post(env, { message: "Shopping list", token: fresh.token, lang: "en" });
  expect((await after.json()).reply).not.toMatch(/eggs/);
});

it("lets texts use the same chain only when the rules cannot act", async () => {
  const AI = fakeAi({ intent: "add_stock", language: "en", items: [{ name: "oat milk", qty: 2, unit: "cartons" }] });
  const guard = memoryGuard();
  const env = { AI, PREVIEW_LLM_DAILY: "5" } as any;
  expect(await understandWithModels("START", env, guard, 7000)).toBeUndefined();
  expect(await understandWithModels("Shopping list", env, guard, 7000)).toBeUndefined();
  expect(await understandWithModels("采购清单", env, guard, 7000)).toBeUndefined();
  expect(AI.run).not.toHaveBeenCalled();
  expect(guard.state.llm.n).toBe(0);
  const odd = "grabbed two cartons of oat milk on the way home";
  const parsed = await understandWithModels(odd, env, guard, 7000);
  expect(AI.run).toHaveBeenCalledTimes(1);
  expect(parsed?.intent).toBe("bought");
  expect(guard.state.llm.n).toBe(1);
  // No models configured: no call, no budget spent.
  expect(await understandWithModels(odd, {} as any, guard, 7000)).toBeUndefined();
  expect(guard.state.llm.n).toBe(1);
});

it("keeps the rules' reading when the model drops part of a message", async () => {
  // @swiftbotlabs: a single-intent model reading keeps only the milk.
  const AI = fakeAi({ intent: "out_of", language: "en", items: [{ name: "milk", qty: null, unit: null }] });
  const env = makeEnv({ AI });
  const say = await previewSession((path, body) => call(env, path, body), "en");
  const out = await say("we are out of milk and need bread");
  expect(AI.run).toHaveBeenCalledTimes(1);
  expect(out.reply).toMatch(/To buy: milk · bread$/);
  expect(out.list).toMatch(/milk · bread/);
});

it("skips an unreachable model tier for a while instead of waiting on it each time", async () => {
  const AI = fakeAi({ intent: "add_stock", language: "en", items: [{ name: "oat milk", qty: 2, unit: "cartons" }] });
  const net = vi.fn(async () => {
    throw new TypeError("fetch failed: connection refused");
  });
  vi.stubGlobal("fetch", net);
  const guard = memoryGuard();
  const env = { AI, AG_API_KEY: AG_KEY, AG_BASE_URL: "https://ag.example.ts.net", PREVIEW_LLM_DAILY: "10" } as any;
  const odd = "grabbed two cartons of oat milk on the way home";
  expect((await understandWithModels(odd, env, guard, 7000))?.intent).toBe("bought");
  const tried = net.mock.calls.length;
  expect(tried).toBeGreaterThan(0);
  expect(guard.state.down?.ag).toBeGreaterThan(Date.now());
  expect((await understandWithModels(odd, env, guard, 7000))?.intent).toBe("bought");
  expect(net.mock.calls.length).toBe(tried);
  expect(AI.run).toHaveBeenCalledTimes(2);
});

it("plays out an arrival in the web preview behind the same one-time token", async () => {
  const AI = fakeAi({ intent: "chitchat", language: "zh", items: [] });
  const env = makeEnv({ AI });
  expect((await post(env, { arrive: true, lang: "zh" })).status).toBe(401);
  const say = await previewSession((path, body) => call(env, path, body), "zh");
  const eggs = await say("鸡蛋没了");
  const res = await post(env, { arrive: true, store: "Costco", token: eggs.token, lang: "zh" });
  expect(res.status).toBe(200);
  const data = await res.json();
  const steps = data.arrive.steps as { who: string; text: string }[];
  expect(steps.map((s) => s.who)).toEqual(["妈妈", "Butler → 爸爸", "爸爸", "Butler → 妈妈"]);
  expect(steps[1].text).toMatch(/^妈妈到 Costco 了/);
  expect(steps[1].text).toMatch(/鸡蛋/);
  expect(steps[3].text).toMatch(/牛奶（爸爸加的）/);
  expect(steps[3].text).toMatch(/面包（爸爸加的）/);
  expect(steps[3].text).not.toMatch(/鸡蛋（爸爸加的）/);
  expect(data.list).toMatch(/牛奶/);
  expect(AI.run).not.toHaveBeenCalled();
  // The token was spent.
  expect((await post(env, { arrive: true, token: eggs.token, lang: "zh" })).status).toBe(409);
});
