import type { Miniflare } from "miniflare";
import { expect } from "vitest";
import { createHmac } from "node:crypto";
export async function workerScenario(
  mf: Miniflare,
  key: Buffer,
  scalar: (sql: string, column: string) => Promise<unknown>,
) {
  async function post(value: string, id = crypto.randomUUID(), from = "test") {
    const body = JSON.stringify({
      event_type: "message.received",
      event_id: id,
      data: {
        sender_handle: { handle: from },
        chat: { id: "chat-" + from },
        parts: [{ type: "text", value }],
      },
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key)
      .update(id + "." + ts + "." + body)
      .digest("base64");
    const response = await mf.dispatchFetch("https://example.org/webhook", {
      method: "POST",
      body,
      headers: {
        "webhook-id": id,
        "webhook-timestamp": ts,
        "webhook-signature": "v1," + signature,
      },
    });
    expect(response.status).toBe(200);
    return (await response.json()).replies[0];
  }
  const id = crypto.randomUUID();
  expect(await post("买了两打鸡蛋和三个番茄", id)).toContain("鸡蛋 +24");
  expect(await post("买了两打鸡蛋和三个番茄", id)).toBeUndefined();
  expect(await post("used 4 eggs")).toContain("20 left");
  expect(await post("今天吃什么")).toContain("番茄炒蛋");
  expect(await post("每周二晚8点提醒倒垃圾")).toContain("下次");
  expect(await scalar("SELECT count(*) AS n FROM messages", "n")).toBe(8);
  await post("need 2 bags of rice");
  await post("need milk");
  await post("set store rice = Corner");
  expect(await post("导出采购清单")).toContain("回复数字");
  expect(await post("2")).toContain("3. Corner");
  const link = (await post("3")).split("\n").at(-1)!;
  expect(link).toMatch(/^https:\/\/example.org\/export#[\w-]{43}$/);
  expect(await post("3")).toBeUndefined();
  const view = await mf.dispatchFetch(link);
  expect(await view.text()).not.toContain("rice");
  const read = async () =>
    (
      await mf.dispatchFetch("https://example.org/export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: new URL(link).hash.slice(1) }),
      })
    ).json();
  const list = await read();
  expect(list).toMatchObject({
    mode: "store",
    version: 1,
    store: "Corner",
    text: "rice 2袋",
    items: [
      {
        name: "rice",
        quantity: 2,
        unit: "bag",
        id: expect.stringMatching(/^[0-9a-f]{32}$/),
      },
    ],
  });
  expect(await read()).toEqual(list);
  await post("bought rice");
  expect(await read()).toMatchObject({ items: [], text: "" });
  // Run through the signed inbound entry point and both local database engines, including
  // two independent sessions racing to claim the same store.
  const code = await scalar(
    "SELECT code FROM households ORDER BY id LIMIT 1",
    "code",
  );
  const second = (value: string) => post(value, crypto.randomUUID(), "second");
  await second("join " + code);
  await post("设置商店 牛奶 = Trader Joe’s");
  const setup = await post("开启到店提醒 TJs");
  const jsonPost = async (path: string, body: object, key?: string) =>
    mf.dispatchFetch("https://example.org" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: "Bearer " + key } : {}),
      },
      body: JSON.stringify(body),
    });
  const { credential, storeId } = await (
    await jsonPost("/arrive/setup", { token: setup.split("#")[1] })
  ).json();
  const adminKey = (await post("常用门店")).split("#")[1];
  const manage = (body: object) => jsonPost("/stores", body, adminKey);
  expect(
    (await manage({ action: "add", store: "TJs", label: "北店" })).status,
  ).toBe(200);
  const favorite = (await (await manage({ action: "list" })).json()).stores[0];
  const visitKey = (
    await (
      await manage({
        action: "enable",
        id: favorite.id,
        scope: "store-list-and-photo-reminder",
      })
    ).json()
  ).credential;
  for (const action of ["arrive", "leave"]) {
    const visit = () =>
      jsonPost("/stores/" + action, { storeId: favorite.id }, visitKey);
    const outcomes = await Promise.all([visit(), visit(), visit()]);
    const notices = (await Promise.all(outcomes.map((r) => r.json()))).filter(
      (n) => n.notify,
    );
    expect(notices).toHaveLength(1);
    if (action === "arrive") expect(notices[0].list).toContain("milk");
    else expect(notices[0].message).toContain("小票");
  }
  const notify = () => jsonPost("/arrive", { storeId }, credential);
  const notices = await Promise.all([notify(), notify()]);
  expect(
    (await Promise.all(notices.map((r) => r.json()))).filter((n) => n.notify),
  ).toHaveLength(1);
  expect(await scalar("SELECT count(*) AS n FROM shopping_trips", "n")).toBe(0);
  expect(await post("我到 Trader Joe’s 了")).toContain("milk");
  expect(await second("I'm at TJs")).toContain("Claim trip");
  const claims = await Promise.all([post("1"), second("1")]);
  expect(claims.filter((v) => /^(你已认领|You claimed)/.test(v))).toHaveLength(
    1,
  );
  expect(await scalar("SELECT count(*) AS n FROM shopping_trips", "n")).toBe(1);
  await post("关闭到店提醒");
  expect((await notify()).status).toBe(401);
  await post("bought milk");
  expect(await scalar("SELECT count(*) AS n FROM shopping_trips", "n")).toBe(0);
  return { post, jsonPost };
}
