import { it, expect, vi, afterEach } from "vitest";
import worker from "../src/event";
import redirect, { eventOrigin } from "../src/event-redirect";
import { TEST_PREVIEW_KEY, fakeGuardNamespace, previewSay } from "./preview-helpers";

afterEach(() => vi.unstubAllGlobals());
const old = {
  LINQ_API_KEY: "old",
  LINQ_WEBHOOK_SECRET: "old",
  SANDBOX_ENABLED: "true",
  SANDBOX_LINE: "+12025550101",
  HYPERDRIVE: { connectionString: "never-connect" },
  SANDBOX_MEMBER_KEY: "1".repeat(32),
  ASSETS: { fetch: async () => new Response("trial script") },
  PREVIEW_TOKEN_KEY: TEST_PREVIEW_KEY,
  PREVIEW_GUARD: fakeGuardNamespace(),
};
let caller = 0;
const call = (path: string, body?: string, env = old) =>
  worker.fetch(
    new Request(eventOrigin + path, {
      method: body ? "POST" : "GET",
      body,
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113." + (++caller % 250),
      },
    }),
    env as any,
  );
it("exposes only the event and does not accept inherited household credentials", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const html = await (await call("/?lang=zh")).text();
  expect(html).toContain("网页试玩");
  expect(html).not.toMatch(/butler-demo|完整厨房/);
  expect(html).toContain("自动回复尚未接通");
  expect(html).toContain("+1 (202) 555-0101");
  expect(html).toContain("sms:+12025550101?&amp;body=START");
  expect(await (await call("/sandbox.js")).text()).toBe("trial script");
  expect(await (await call("/api/health")).json()).toEqual({
    ok: true,
    smsConfigured: false,
  });
  expect((await call("/webhook", "{}")).status).toBe(410);
  expect((await call("/linq/event/webhook", "{}")).status).toBe(503);
  expect(
    (
      await call("/linq/event/webhook", "{}", {
        ...old,
        SANDBOX_LINQ_API_KEY: "event",
        SANDBOX_LINQ_WEBHOOK_SECRET: "test",
      } as any)
    ).status,
  ).toBe(401);
  for (const path of [
    "/app",
    "/auth/google",
    "/stores",
    "/arrive",
    "/export",
    "/mock",
    "/healthz",
  ])
    expect((await call(path)).status).toBe(410);
  expect(
    await previewSay((path, body) => call(path, body), ["Out of eggs", "Shopping list"], "en"),
  ).toMatchObject({ simulated: true, reply: expect.stringMatching(/eggs/) });
  expect(fetch).not.toHaveBeenCalled();
});
it("preserves only the locale on public links and never forwards old private links or posts", async () => {
  for (const path of [
    "/try/zh/",
    "/shopping/?lang=zh&code=example",
    "/return-radar/?lang=zh",
    "/?lang=zh&next=https://example.org",
  ]) {
    const r = redirect.fetch(
      new Request("https://butler-demo.vvtao.app" + path),
    );
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(eventOrigin + "/?lang=zh#start");
  }
  expect((await call("/try/en/")).headers.get("location")).toBe(
    eventOrigin + "/?lang=en#start",
  );
  expect(
    redirect.fetch(new Request("https://example.org/export?token=demo")).status,
  ).toBe(410);
  expect(
    redirect.fetch(new Request("https://example.org/", { method: "POST" }))
      .status,
  ).toBe(410);
});

it("limits native universal links to the checklist and publishes app support", async () => {
  const a = await call("/.well-known/apple-app-site-association");
  expect(a.status).toBe(200);
  const body = await a.json();
  expect(body.applinks.details[0].components).toEqual([{ "/": "/checklist" }]);
  expect(body.appclips.apps).toEqual(["FXQRBV7H58.app.vvtao.butler.Clip"]);
  for (const path of ["/privacy", "/support"])
    expect((await call(path)).status).toBe(200);
});

it("lets only the Merry Shipmas portal embed the home page", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const csp = (await call("/")).headers.get("content-security-policy") ?? "";
  expect(csp).toContain(
    "frame-ancestors https://app.merryshipmas.com https://merryshipmas.com;",
  );
  expect(csp).not.toContain("frame-ancestors 'none'");
});

const brain = (message: string, history: string[] = [], lang = "zh") =>
  previewSay((path, body) => call(path, body), [...history, message], lang);

it("understands a tester's own purchase in the web preview, not just the examples", async () => {
  vi.stubGlobal("fetch", vi.fn());
  // Reported by a tester: the custom purchase fell back to the hint and the list looked empty.
  const custom = "买了2盒牛奶和一袋大米";
  const bought = await brain(custom, ["买了12个鸡蛋和3个番茄"]);
  expect(bought.understood).toBe(true);
  expect(bought.reply).toMatch(/牛奶 \+2/);
  expect(bought.reply).toMatch(/大米 \+1/);
  const history = ["买了12个鸡蛋和3个番茄", custom];
  const stock = (await brain("家里还有什么", history)).reply;
  expect(stock).toMatch(/鸡蛋 × 12/);
  expect(stock).toMatch(/牛奶 × 2/);
  expect(stock).toMatch(/大米 × 1/);
  expect((await brain("用了1盒牛奶", history)).reply).toMatch(/牛奶 −1/);
  const out = [...history, "大米用完了"];
  expect((await brain("大米用完了", history)).reply).toMatch(/大米/);
  expect((await brain("采购清单", out)).reply).toMatch(/大米/);
  expect((await brain("买了1袋大米", out)).reply).toMatch(/大米 \+1/);
  expect((await brain("采购清单", [...out, "买了1袋大米"])).reply).not.toMatch(/大米/);
  const en = await brain("Bought 2 cartons of milk and a bag of rice", [], "en");
  expect(en.understood).toBe(true);
  expect(en.reply).toMatch(/milk \+2/i);
  // The examples keep their original replies.
  expect((await brain("买了12个鸡蛋和3个番茄")).reply).toMatch(/鸡蛋 \+12 · 番茄 \+3/);
  const unknown = await brain("今天天气怎么样");
  expect(unknown.understood).toBe(false);
});

it("keeps intent words like need/get out of item names in the web preview", async () => {
  vi.stubGlobal("fetch", vi.fn());
  // Reported by a tester: "need" stayed in the item name.
  const eggs = ["Bought 12 eggs and 3 tomatoes", "Used 12 eggs", "Shopping list", "Bought 6 eggs"];
  const said = "we are out of milk and need bread";
  const out = await brain(said, eggs, "en");
  expect(out.understood).toBe(true);
  expect(out.reply).toMatch(/milk · bread/);
  expect(out.reply).not.toMatch(/need/i);
  expect((await brain("Shopping list", [...eggs, said], "en")).reply).toMatch(/milk · bread$/);
  expect((await brain("Out of milk and get bread", [], "en")).reply).not.toMatch(/get/i);
  const need = await brain("we need bread", [], "en");
  expect(need.understood).toBe(true);
  expect(need.reply).toMatch(/bread/);
  expect(need.reply).not.toMatch(/need/i);
  expect((await brain("Shopping list", ["we need bread", "Bought 1 loaf of bread"], "en")).reply).not.toMatch(/bread/);
  expect((await brain("还要买面包", [], "zh")).reply).not.toMatch(/要买面包|买面包/);
});
