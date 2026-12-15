import { it, expect, vi, afterEach } from "vitest";
import { fixture } from "./setup";
afterEach(() => vi.unstubAllGlobals());
it("search links, non-Asian grocery list, empty orders", async () => {
  const { say } = fixture();
  await say("out of milk");
  await say("need 2 bottles of dish soap");
  const r = await say("下单");
  for (const s of [
    "instacart.com/store/s?k=milk",
    "instacart.com/store/s?k=dish%20soap",
    "不会替你下单付款",
    "doordash.com",
  ])
    expect(r).toContain(s);
  expect(r).not.toContain("hungrypanda");
  expect(await say("order", "b")).toContain("empty");
});
it("Instacart measurements, bearer, failure fallback", async () => {
  const { say, env } = fixture();
  env.INSTACART_API_KEY = crypto.randomUUID();
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        products_link_url:
          "https://customers.dev.instacart.tools/store/shopping_lists/123",
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", send);
  await say("need 2 dozen eggs and 1 jin pork");
  expect(await say("order")).toContain("shopping_lists/123");
  const [url, opts] = send.mock.calls[0];
  expect(url).toMatch(/products\/products_link$/);
  expect(opts.headers.authorization === "Bearer " + env.INSTACART_API_KEY).toBe(
    true,
  );
  const b = JSON.parse(opts.body);
  expect(b.link_type).toBe("shopping_list");
  expect(
    b.line_items.map((i) => [i.name, i.line_item_measurements[0]]),
  ).toEqual([
    ["eggs", { quantity: 24, unit: "each" }],
    ["pork", { quantity: 500, unit: "gram" }],
  ]);
  expect(await say("order")).toContain("instacart.com/store/s?k=");
});
it("Asian groceries and single-platform routing", async () => {
  const { say } = fixture();
  await say("要买牛奶、豆腐和酸菜");
  const all = await say("下单");
  for (const s of [
    "instacart.com/store/s?k=milk",
    "doordash.com/search/store/milk/",
    "ubereats.com/search?q=milk",
    "hungrypanda.co",
    "fantuanorder.com",
  ])
    expect(all).toContain(s);
  const one = await say("用 doordash 买菜");
  expect(one).toContain("doordash.com/search/store/tofu/");
  expect(one).not.toMatch(/instacart|ubereats/i);
  expect(await say("用熊猫买菜")).toContain("在应用里搜：牛奶、豆腐");
});
it("requested dish first, free-text and platform filtering", async () => {
  const { say } = fixture();
  const r = await say("今晚点外卖，想吃寿司");
  for (const s of [
    "1. 寿司",
    "doordash.com/search/store/sushi/",
    "ubereats.com/search?q=sushi",
    "不会替你付款",
  ])
    expect(r).toContain(s);
  expect(r.match(/doordash.com\/search/g)).toHaveLength(3);
  const panda = await say("用熊猫点");
  expect(panda).toContain("用熊猫外卖点");
  expect(panda).toContain("hungrypanda.co");
  expect(panda).not.toMatch(/doordash|寿司|汉堡|披萨/i);
  const food = await say("想吃螺蛳粉");
  expect(food).toContain("1. 螺蛳粉");
  expect(food).toContain("hungrypanda.co");
  expect(food).toContain("search/store/" + encodeURIComponent("螺蛳粉") + "/");
});
it("optional LLM: skip known and unset, normalize fenced JSON, survive failure", async () => {
  const { say, env } = fixture(),
    send = vi.fn();
  vi.stubGlobal("fetch", send);
  await say("blorp");
  env.LLM_MODEL = "test";
  env.LLM_BASE_URL = "https://example.invalid/v1";
  env.LLM_API_KEY = crypto.randomUUID();
  await say("need milk");
  expect(send).not.toHaveBeenCalled();
  const fence = String.fromCharCode(96).repeat(3);
  send.mockResolvedValueOnce(
    Response.json({
      choices: [
        {
          message: {
            content:
              fence +
              "json\n" +
              JSON.stringify({
                intent: "bought",
                items: [{ name: "eggs", qty: 2, unit: "dozen" }],
              }) +
              fence,
          },
        },
      ],
    }),
  );
  expect(
    await say("the kids demolished the egg supply so I restocked two dozen"),
  ).toContain("eggs +24");
  const [url, opts] = send.mock.calls[0];
  expect(url).toContain("/v1/chat/completions");
  expect(
    opts.headers.get("authorization") === "Bearer " + env.LLM_API_KEY,
  ).toBe(true);
  expect(JSON.parse(opts.body).model).toBe("test");
  send.mockRejectedValueOnce(new Error());
  expect(await say("blorp zing")).toContain("help");
});
