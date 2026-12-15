import { it, expect, vi, afterEach } from "vitest";
import { fixture } from "./setup";
import worker from "../src/index";

afterEach(() => vi.useRealTimers());

async function testHome() {
  const f = fixture();
  const { env } = f;
  env.MOCK = "true";
  env.EXPORT_ORIGIN = "https://demo.invalid";
  function call(path: string, key = "", body?: object) {
    return worker.fetch(
      new Request("https://demo.invalid" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + key,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
      {} as any,
    );
  }
  const sms = async (text: string, from = "one") =>
    (await (await call("/mock/message", "", { from, text })).json())
      .replies[0] as string;
  const admin = async (from = "one", command = "常用门店") => {
    const link = await sms(command, from);
    const key = link.split("#")[1].split("\n")[0];
    const api = (body: object) => call("/stores", key, body);
    const list = async () =>
      (await (await api({ action: "list" })).json()).stores;
    const add = async (label: string, store: string) => {
      expect((await api({ action: "add", label, store })).status).toBe(200);
      return (await list()).find((s: any) => s.label === label).id;
    };
    const enable = async (id: string) => {
      const r = await api({
        action: "enable",
        scope: "store-list-and-photo-reminder",
        id,
      });
      expect(r.status).toBe(200);
      return (await r.json()).credential as string;
    };
    return { key, api, list, add, enable };
  };
  const visit = (credential: string, storeId: string, action = "arrive") =>
    call("/stores/" + action, credential, { storeId });
  await sms("need 2 bags of rice");
  await sms("set store rice = Trader Joe’s");
  await sms("need milk");
  await sms("set store milk = Costco");
  await sms("need coffee");
  return { ...f, sms, admin, call, visit };
}

it("manages favorites with a private expiring household link, even before a list exists", async () => {
  const { admin, call, visit, sms, rows, sql, env } = await testHome();
  const a = await admin();
  const html = await call("/stores");
  expect(html.headers.get("cache-control")).toContain("no-store");
  expect(await html.text()).not.toMatch(/rice|shops1_|visit1_|milk/);
  const north = await a.add("North", "TJs");
  const south = await a.add("South", "Trader Joes");
  expect((await a.list()).map((x: any) => x.store)).toEqual([
    "Trader Joe's",
    "Trader Joe's",
  ]);
  expect(
    (await a.api({ action: "add", label: "north", store: "Other" })).status,
  ).toBe(409);
  expect(
    (
      await a.api({
        action: "add",
        label: "Test",
        store: "Shop",
        location: "none",
      })
    ).status,
  ).toBe(400);
  expect((await a.api({ action: "enable", id: north })).status).toBe(400);
  const before = rows("SELECT * FROM shopping");
  const device = await a.enable(north);
  const b = await admin("two", "manage favorite stores");
  expect(await b.list()).toEqual([]);
  for (const input of [
    { action: "remove" },
    { action: "rename", label: "test" },
    { action: "enable", scope: "store-list-and-photo-reminder" },
  ]) {
    expect((await b.api({ ...input, id: north })).status).toBe(409);
  }
  expect((await call("/stores", device, { action: "list" })).status).toBe(401);
  expect((await visit(a.key, north)).status).toBe(401);
  expect((await visit(device, south)).status).toBe(401);
  expect(
    (await a.api({ action: "rename", id: north, label: "Market" })).status,
  ).toBe(200);
  expect((await a.list())[0]).toMatchObject({
    id: north,
    label: "Market",
    enabled: 1,
  });
  env.AI = { run: vi.fn() };
  expect(await sms("Bearer " + device)).toBeUndefined();
  expect(await sms("https://demo.invalid/stores#" + a.key)).toBeUndefined();
  expect(env.AI.run).not.toHaveBeenCalled();
  const saved = JSON.stringify([
    rows("SELECT * FROM messages"),
    rows("SELECT * FROM store_admin"),
    rows("SELECT * FROM store_devices"),
  ]);
  expect(saved).not.toContain(device);
  expect(saved).not.toContain(a.key);
  expect((await a.api({ action: "remove", id: north })).status).toBe(200);
  expect((await visit(device, north)).status).toBe(401);
  expect(rows("SELECT * FROM shopping")).toEqual(before);
  const fresh = await admin();
  expect((await a.api({ action: "list" })).status).toBe(401);
  sql.exec("UPDATE store_admin SET expires_at=0");
  expect((await fresh.api({ action: "list" })).status).toBe(401);
});

it("keeps stores, opt-ins and cooldowns separate and prompts for a photo once after an eligible visit", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { admin, sms, visit, call, rows } = await testHome();
  const a = await admin("one", "favorite stores");
  const tj = await a.add("Trader", "TJs");
  const costco = await a.add("Club", "Costco");
  const empty = await a.add("Market", "Whole Foods");
  const d = await a.enable(tj),
    c = await a.enable(costco),
    e = await a.enable(empty);
  const before = () =>
    [
      "messages",
      "events",
      "shopping",
      "items",
      "inv_log",
      "shopping_trips",
      "shopping_exports",
    ].map((k) => rows("SELECT * FROM " + k));
  const original = before();
  for (const action of ["arrive", "leave"]) {
    expect(await (await visit(e, empty, action)).json()).toEqual({
      notify: false,
    });
    for (const extra of [
      { location: "test" },
      { photo: "test" },
      { address: "test" },
    ]) {
      expect(
        (await call("/stores/" + action, d, { storeId: tj, ...extra })).status,
      ).toBe(400);
    }
  }
  expect(await (await visit(d, tj, "leave")).json()).toEqual({ notify: false });
  const first = await (await visit(d, tj)).json();
  expect(first).toMatchObject({ notify: true, list: "rice 2 bag", count: 1 });
  expect(await (await visit(c, costco)).json()).toMatchObject({
    notify: true,
    list: "milk",
  });
  expect(await (await visit(d, tj)).json()).toEqual({ notify: false });
  expect(before()).toEqual(original);
  await sms("bought rice");
  expect(await (await visit(d, tj, "leave")).json()).toEqual({
    notify: true,
    message: expect.stringContaining("receipt"),
  });
  expect(await (await visit(d, tj, "leave")).json()).toEqual({ notify: false });
  vi.advanceTimersByTime(3 * 3600 * 1000);
  expect(await (await visit(c, costco, "leave")).json()).toEqual({
    notify: false,
  });
  expect(await (await visit(d, tj)).json()).toEqual({ notify: false });
  expect((await visit(c, costco)).status).toBe(200);
  vi.advanceTimersByTime(90 * 86400 * 1000);
  expect((await visit(c, costco)).status).toBe(401);
});

it("keeps household favorites shared and device permissions individual", async () => {
  const { admin, sms, visit, first } = await testHome();
  const a = await admin();
  const id = await a.add("Club", "Costco");
  const original = await a.enable(id);
  const key = await a.enable(id);
  expect((await visit(original, id)).status).toBe(401);
  await sms("join " + first("households").code, "two");
  const b = await admin("two");
  expect(await b.list()).toMatchObject([{ id, enabled: 0 }]);
  const second = await b.enable(id);
  expect((await a.api({ action: "revoke", id })).status).toBe(200);
  expect((await visit(key, id)).status).toBe(401);
  expect((await visit(second, id)).status).toBe(200);
  await sms("STOP", "two");
  expect((await visit(second, id, "leave")).status).toBe(401);
  expect((await b.api({ action: "list" })).status).toBe(401);
  const own = await a.enable(id);
  await sms("关闭到店提醒");
  expect((await visit(own, id)).status).toBe(401);
});
