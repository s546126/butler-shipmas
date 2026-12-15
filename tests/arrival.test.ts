import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./setup";
import worker from "../src/index";
import { prompt as arrivalPrompt } from "../src/arrival-page";
import { cspIssues, run } from "./page-harness";

afterEach(() => vi.useRealTimers());
async function setup() {
  const f = fixture();
  const origin = "https://trip.example";
  f.env.MOCK = "true";
  f.env.EXPORT_ORIGIN = origin;
  const request = (path: string, data?: object, credential?: string) =>
    worker.fetch(
      new Request(origin + path, {
        method: data ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          ...(credential ? { authorization: "Bearer " + credential } : {}),
        },
        body: JSON.stringify(data),
      }),
      f.env,
      {} as any,
    );
  async function sms(text: string, from = "alpha") {
    const r = await request("/mock/message", { text, from });
    return (await r.json()).replies[0] as string;
  }
  await sms("need 2 bags of rice");
  await sms("set store rice = Trader Joe’s");
  await sms("need milk");
  await sms("set store milk = Corner");
  await sms("need coffee");
  async function enable(who = "alpha") {
    const reply = await sms("enable arrival alerts for TJ's", who);
    const url = new URL(reply.split("\n").at(-1)!);
    expect(url.origin + url.pathname).toBe(origin + "/arrive/setup");
    expect(url.hash).toMatch(/^#pair1_[\w-]{43}$/);
    return url.hash.slice(1);
  }
  const pair = (token: string) => request("/arrive/setup", { token });
  const device = async (token: string) => {
    const res = await pair(token);
    expect(res.status).toBe(200);
    return (await res.json()) as {
      storeId: string;
      credential: string;
      store: string;
    };
  };
  const arrive = (d: { storeId: string; credential: string }) =>
    request("/arrive", { storeId: d.storeId }, d.credential);
  return { ...f, request, sms, enable, pair, device, arrive };
}

it("pairs once on explicit confirmation, keeps credentials out of logs and rejects unrelated tokens", async () => {
  const { request, sms, enable, pair, first, rows, arrive, env } =
    await setup();
  const token = await enable();
  const preview = await request("/arrive/setup");
  expect(preview.headers.get("cache-control")).toContain("no-store");
  expect(await preview.text()).not.toMatch(/Trader|rice|alpha|pair1_/);
  const attempts = await Promise.all([pair(token), pair(token)]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 401]);
  const ok = attempts.find((r) => r.ok)!;
  expect(ok.headers.get("cache-control")).toContain("no-store");
  const device = await ok.json();
  expect(device).toMatchObject({
    store: "Trader Joe's",
    credential: expect.stringMatching(/^arr1_[\w-]{43}$/),
  });
  const link = await sms("export shopping list by category");
  const exportToken = link.split("#")[1];
  const shared = first("households").code;
  for (const credential of [token, exportToken, shared, "alpha", ""]) {
    expect((await arrive({ ...device, credential })).status).toBe(401);
  }
  expect((await request("/export", { token: device.credential })).status).toBe(
    410,
  );
  expect((await request("/arrive/setup", { token: exportToken })).status).toBe(
    401,
  );
  expect((await request("/arrive")).status).toBe(405);
  env.AI = { run: vi.fn() };
  expect(await sms("Bearer " + device.credential)).toBeUndefined();
  expect(
    await sms("https://trip.example/arrive/setup#" + token),
  ).toBeUndefined();
  expect(env.AI.run).not.toHaveBeenCalled();
  const stored = JSON.stringify([
    first("arrival_access"),
    rows("SELECT * FROM messages"),
  ]);
  expect(stored).not.toContain(device.credential);
  expect(stored).not.toContain(token);
});

it("allows only a store ID for its paired household and device, and never sends texts or creates a trip", async () => {
  const { request, sms, enable, device, arrive, rows, first } = await setup();
  const a = await device(await enable());
  await sms("need eggs", "beta");
  await sms("set store eggs = TJs", "beta");
  const b = await device(await enable("beta"));
  expect(a.storeId).not.toBe(b.storeId);
  expect((await arrive({ ...a, storeId: b.storeId })).status).toBe(401);
  expect((await arrive({ ...b, storeId: a.storeId })).status).toBe(401);
  const before = () =>
    [
      "events",
      "messages",
      "members",
      "shopping",
      "shopping_exports",
      "items",
      "inv_log",
    ].map((table) => rows("SELECT * FROM " + table));
  const snapshot = before();
  for (const body of [
    { storeId: a.storeId, location: "fictional" },
    { storeId: a.storeId, household_id: 2 },
    { store: "TJs" },
    { storeId: 123 },
  ])
    expect((await request("/arrive", body, a.credential)).status).toBe(400);
  expect(
    (await request("/arrive?event=1", { storeId: a.storeId }, a.credential))
      .status,
  ).toBe(400);
  const response = await arrive(a);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const result = await response.json();
  expect(result).toEqual({
    notify: true,
    count: 1,
    message: expect.stringContaining("1 item"),
  });
  expect(JSON.stringify(result)).not.toMatch(
    /Trader|rice|milk|coffee|alpha|eggs|https/,
  );
  expect(await (await arrive(b)).json()).toMatchObject({
    notify: true,
    count: 1,
  });
  expect(first("shopping_trips")).toBeUndefined();
  expect(before()).toEqual(snapshot);
});

it("suppresses quiet stores and duplicate entries without recording a log or extending the cooldown", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { sms, arrive, device, first } = await setup();
  const privateLink = await sms("开启到店提醒 缺德舅");
  const d = await device(privateLink.split("#")[1]);
  await sms("bought rice");
  expect(await (await arrive(d)).json()).toEqual({ notify: false });
  expect(first("arrival_access").notify_after).toBe(0);
  await sms("need rice");
  expect(await (await arrive(d)).json()).toEqual({ notify: false });
  await sms("set store rice = TJs");
  const results = await Promise.all([arrive(d), arrive(d), arrive(d)]);
  const payloads = await Promise.all(results.map((r) => r.json()));
  expect(payloads.filter((p) => p.notify)).toEqual([
    { notify: true, count: 1, message: expect.stringContaining("待买") },
  ]);
  const time = first("arrival_access").notify_after;
  vi.setSystemTime((time - 1) * 1000);
  expect(await (await arrive(d)).json()).toEqual({ notify: false });
  expect(first("arrival_access").notify_after).toBe(time);
  vi.setSystemTime((time + 1) * 1000);
  expect(await (await arrive(d)).json()).toMatchObject({
    notify: true,
    count: 1,
  });
});

it.each([
  "关闭到店提醒",
  "disable arrival alerts",
  "STOP",
  "switch",
  "remove",
  "replace",
  "expire",
])("permanently invalidates a paired credential on %s", async (action) => {
  const { sms, enable, device, arrive, sql, first } = await setup();
  const d = await device(await enable());
  switch (action) {
    case "switch": {
      const original = first("households").code;
      const another = await sms("hi", "beta");
      const code = another.match(/\b[A-Z0-9]{6}\b/)![0];
      await sms("join " + code);
      expect(first("members").household_id).toBe(2);
      await sms("join " + original);
      break;
    }
    case "remove":
      sql.exec("DELETE FROM members");
      break;
    case "replace":
      await enable();
      break;
    case "expire":
      sql.exec("UPDATE arrival_access SET expires_at=0");
      break;
    default:
      await sms(action);
      break;
  }
  expect((await arrive(d)).status).toBe(401);
  await sms("hi");
  expect((await arrive(d)).status).toBe(401);
});

it("denies stale or revoked setup links and refuses unknown stores", async () => {
  const { sms, enable, pair, sql, first } = await setup();
  expect(await sms("enable arrival alerts for Other")).toContain("No unbought");
  expect(first("arrival_access")).toBeUndefined();
  const expired = await enable();
  sql.exec("UPDATE arrival_access SET expires_at=0");
  expect((await pair(expired)).status).toBe(401);
  const revoked = await enable();
  await sms("关闭到店提醒");
  expect((await pair(revoked)).status).toBe(401);
});

it("after pairing, fills a copyable Shortcuts prompt in the page language without putting the key in the HTML", async () => {
  const { request, enable, env } = await setup();
  for (const zh of [true, false]) {
    const preview = await worker.fetch(
      new Request("https://trip.example/arrive/setup", {
        headers: { "accept-language": zh ? "zh-CN" : "en-US" },
      }),
      env,
      {} as any,
    );
    expect(preview.status).toBe(200);
    const html = await preview.text();
    expect(
      cspIssues(html, preview.headers.get("content-security-policy")!),
    ).toEqual([]);
    expect(html).not.toMatch(/Trader|arr1_|pair1_|storeId":/);
    expect(html).toContain('href="shortcuts://create-shortcut"');
    expect(html).toContain(zh ? "复制 Prompt" : "Copy prompt");
    expect(html).toContain(zh ? "密钥只显示一次" : "The key is shown once");
    expect(html).toContain(zh ? "请勿转发" : "Don’t forward");
    expect(html).toMatch(
      zh
        ? /<summary>手动填写字段（备用）/
        : /<summary>Manual fields \(fallback\)/,
    );
    if (!zh) expect(html).not.toMatch(/[㐀-鿿　-〿＀-￯]/);
    const template = arrivalPrompt(zh);
    if (!zh) expect(template).not.toMatch(/[㐀-鿿]/);

    const token = await enable();
    let paired: any;
    const page = run(html, {
      origin: "https://trip.example",
      hash: token,
      fetch: async (url, init) => {
        const res = await request(url, JSON.parse(init.body));
        paired = await res.clone().json();
        return res;
      },
    });
    expect(page.el("prompt").value).toBe("");
    await page.el("pair").onclick();
    expect(page.el("recipe").hidden).toBe(false);
    const text = page.el("prompt").value;
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text).toContain("https://trip.example/arrive");
    expect(text).toContain("Authorization");
    expect(text).toContain("Bearer " + paired.credential);
    expect(text).toContain(paired.storeId);
    expect(text).toMatch(
      zh
        ? /仅当 notify 为真时[\s\S]*message/
        : /Only if notify is true[\s\S]*message/,
    );
    expect(text).toContain(
      zh ? "「到达 Trader Joe's」" : '"Arrive at Trader Joe\'s"',
    );
    expect(page.el("auth").value).toBe("Bearer " + paired.credential);
    expect(page.el("automation").textContent).toContain("Trader Joe's");
    await page.el("copyPrompt").onclick();
    expect(page.copied).toEqual([text]);
    // The prompt the user generates must work against the real endpoint.
    const res = await request(
      "/arrive",
      { storeId: paired.storeId },
      paired.credential,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ notify: expect.any(Boolean) });
  }
});
