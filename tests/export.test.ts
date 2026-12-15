import { it, expect, vi } from "vitest";
import { fixture } from "./setup";
import { handle } from "../src/service";
import { parse } from "../src/parser";
import { exportPage, prompt } from "../src/export-page";
import { cspIssues, run } from "./page-harness";
import { readExport } from "../src/shopping-export";

function setup() {
  const f = fixture();
  f.env.EXPORT_ORIGIN = "https://butler.example";
  const token = (s: string) => {
    const link = new URL(s.split("\n").find((l) => l.startsWith("https://"))!);
    expect(link.origin + link.pathname).toBe("https://butler.example/export");
    expect(link.search).toBe("");
    expect(link.hash).toMatch(/^#[\w-]{43}$/);
    return link.hash.slice(1);
  };
  const get = async (s: string) => (await readExport(f.db, token(s)))!;
  return { ...f, get, token };
}

it.each([
  ["导出采购清单", "export", ""],
  ["请导出购物清单！", "export", ""],
  ["Export my shopping list.", "export", ""],
  ["please export the grocery list", "export", ""],
  ["按类目导出采购清单", "export_category", ""],
  ["导出采购清单 按类目", "export_category", ""],
  ["export shopping list by category", "export_category", ""],
  ["导出采购清单 按商店", "export_store", ""],
  ["按商店导出采购清单：街角超市", "export_store", "街角超市"],
  ["export grocery list for Corner Shop", "export_store", "Corner Shop"],
  ["export shopping list by store", "export_store", ""],
  ["购物清单", "shopping", ""],
])("local command %s", (text, intent, arg) => {
  expect(parse(text)).toMatchObject({ intent, arg });
});

it("retains names, canonical quantities/units, uncategorized items and >25 rows without inference or writes", async () => {
  const { say, db, first, rows, env, get } = setup();
  await say("need 2 bags of rice");
  await say("need milk");
  await say("need apples");
  await say("bought apples");
  const m = first("members");
  for (let i = 0; i < 28; i++)
    await db
      .add(m, {
        key: "test" + i,
        name: "保鲜盒 <" + i + ">",
        qty: i === 0 ? 1.25 : null,
        unit: "kg",
      })
      .run();
  const before = ["shopping", "items", "inv_log"].map((t) =>
    rows("SELECT * FROM " + t),
  );
  env.AI = { run: vi.fn() };
  expect(await say("导出采购清单")).toContain("1. 整张清单");
  const data = await get(await say("1"));
  expect(data).toMatchObject({ version: 1, mode: "category", store: null });
  expect(data.items).toHaveLength(30);
  expect(data.items[0]).toMatchObject({
    name: "rice",
    quantity: 2,
    unit: "bag",
    title: "rice 2袋",
    store: null,
  });
  expect(data.items[1]).toMatchObject({
    name: "milk",
    quantity: null,
    unit: null,
    title: "milk",
  });
  expect(data.text).toContain("未分类\n保鲜盒 <0> 1.25公斤\n保鲜盒 <1> kg");
  expect(data.text).not.toContain("apple");
  expect(env.AI.run).not.toHaveBeenCalled();
  expect(
    ["shopping", "items", "inv_log"].map((t) => rows("SELECT * FROM " + t)),
  ).toEqual(before);
});

it("strictly filters one explicitly assigned store, never guessing from a product or platform", async () => {
  const { say, get, first } = setup();
  await say("need milk");
  await say("need eggs");
  await say("need rice");
  await say("导出采购清单");
  expect(await say("2")).toContain("设置商店");
  expect(await say("设置商店 牛奶 = 街角超市")).toContain("街角超市");
  expect(await say("set store eggs = Corner Shop")).toContain("Corner Shop");
  await say("need eggs", "other");
  await say("set store eggs = Unrelated", "other");
  await say("export shopping list");
  const choices = await say("2");
  expect(choices).toContain("3. Corner Shop");
  expect(choices).toContain("4. 街角超市");
  expect(choices).not.toContain("Unrelated");
  expect(await say("2")).toContain("current menu");
  const data = await get(await say("3"));
  expect(data).toMatchObject({
    mode: "store",
    store: "Corner Shop",
    text: "eggs",
  });
  expect(data.items.map((i) => i.name)).toEqual(["eggs"]);
  expect(
    await get(await say("export shopping list for CORNER SHOP")),
  ).toMatchObject({ text: "eggs" });
  expect(
    (await get(await say("按商店导出采购清单：街角超市"))).items.map(
      (i) => i.name,
    ),
  ).toEqual(["milk"]);
  expect(
    await get(await say("export shopping list for Nowhere")),
  ).toMatchObject({ mode: "store", items: [], text: "" });
  expect((await get(await say("按类目导出采购清单"))).items).toHaveLength(3);
  await say("设置商店 牛奶 = -");
  expect(first("shopping").store).toBeNull();
  expect(await get(await say("按商店导出采购清单：街角超市"))).toMatchObject({
    items: [],
    text: "",
  });
});

it("pins family and store at issuance, rechecks membership and exports only currently unbought rows", async () => {
  const { say, rows, db, token, get } = setup();
  await say("need rice");
  await say("need coffee", "second");
  const code = rows("SELECT code FROM households ORDER BY id")[0].code;
  const link = await say("export shopping list by category", "second");
  const t = token(link);
  expect((await get(link)).text).toContain("coffee");
  expect((await get(link)).text).not.toContain("rice");
  await say("join " + code, "second");
  expect(await readExport(db, t)).toBeUndefined();
  const shared = await say("export shopping list by category");
  expect((await get(shared)).items.map((i) => i.name)).toEqual([
    "rice",
    "coffee",
  ]);
  await say("bought rice", "second");
  expect((await get(shared)).items.map((i) => i.name)).toEqual(["coffee"]);
  await say("STOP");
  expect(await readExport(db, token(shared))).toBeUndefined();
});

it("GET and HEAD previews do not redeem links. POST ignores forged scope, redacts logs and expires at ten minutes", async () => {
  const { say, token, db, first, sent } = setup();
  const who = "+12025550123";
  await say("need pomelo", who);
  const t = token(await say("按类目导出采购清单", who));
  const url = "https://butler.example/export#" + t;
  const request = (method: string, data?: object) =>
    exportPage(
      new Request(url, {
        method,
        body: JSON.stringify(data),
        headers: { "content-type": "application/json" },
      }),
      db,
      false,
    );
  for (const method of ["HEAD", "GET", "GET"]) {
    const res = await request(method);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const page = await res.text();
    expect(page).not.toContain(t);
    expect(page).not.toContain("pomelo");
    if (method === "HEAD") expect(page).toBe("");
  }
  const read = () =>
    request("POST", { token: t, household_id: 2222, store: "wrong" });
  const data = await (await read()).text();
  expect(data).toContain("pomelo");
  expect(data).not.toContain(who);
  expect(data).not.toMatch(
    /household|handle|added_by|chat_id|added_at|digest|code/,
  );
  expect(await (await read()).text()).toEqual(data);
  expect(sent()[0].text).not.toContain(t);
  expect(first("shopping_exports").digest).not.toEqual(t);
  expect((await request("POST", { token: "x".repeat(43) })).status).toBe(410);
  expect((await request("POST", {})).status).toBe(410);
  Object.assign(db, { now: db.now + 600 });
  expect((await read()).status).toBe(410);
});

it("handles empty lists and keeps per-entry identity through edits, links, modes and languages only", async () => {
  const { say, get } = setup();
  const all = () => say("export shopping list by category").then(get);
  expect(await all()).toMatchObject({ items: [], text: "" });
  await say("need 2 bags of rice");
  const original = (await all()).items[0];
  expect(original.marker).toBe("butler-shopping-" + original.id);
  await say("set store rice = East");
  await say("need 4 bags of rice");
  expect(
    (await get(await say("按商店导出采购清单 East"))).items[0],
  ).toMatchObject({
    id: original.id,
    marker: original.marker,
    quantity: 4,
    title: "rice 4袋",
  });
  await say("need rice", "other");
  expect(
    (await get(await say("按类目导出采购清单", "other"))).items[0].id,
  ).not.toBe(original.id);
  await say("bought rice");
  await say("need rice");
  expect((await all()).items[0].id).not.toBe(original.id);
});

it("keeps numeric choices local, member/chat scoped, single-use, and short-lived", async () => {
  const { say, db, event, rows, first } = setup();
  await say("导出采购清单");
  expect(await say("1", "other")).toBeUndefined();
  const wrong = event("1");
  wrong.data.chat.id = "other-chat";
  expect(await handle(db, wrong)).toEqual([]);
  expect(first("members").chat_id).toBe("chat-a");
  const replies = await Promise.all([say("1"), say("1")]);
  expect(replies.filter(Boolean)).toHaveLength(1);
  await say("导出采购清单");
  Object.assign(db, { now: db.now + 300 });
  expect(await say("1")).toBeUndefined();
  await say("导出采购清单");
  await say("STOP");
  expect(await say("1")).toBeUndefined();
  expect(first("members").opted_out).toBe(1);
  expect(rows("SELECT * FROM shopping_exports")).toEqual([]);
});

it("does not send links to group or opted-out chats", async () => {
  const { db, event, first } = setup();
  const e = event("export shopping list by category");
  e.data.chat.is_group = true;
  expect(await handle(db, e)).toEqual([]);
  expect(first("members")).toBeUndefined();
  const blocked = event("按类目导出采购清单");
  blocked.data.chat.health_status = { status: "OPTED_OUT" };
  expect(await handle(db, blocked)).toEqual([]);
  expect(first("shopping_exports")).toBeUndefined();
});

it("backfills legacy shopping IDs without assigning a store or changing quantities", async () => {
  const { first, say } = fixture(true);
  const before = first("shopping");
  expect(before).toMatchObject({
    export_id: expect.stringMatching(/^[0-9a-f]{32}$/),
    store: null,
    qty: 2,
    unit: "bag",
    name: "大米",
  });
  await say("按类目导出采购清单");
  expect(first("shopping")).toEqual(before);
});

it("selects only assigned stores across pages and can cancel without an export", async () => {
  const { db, say, first, get } = setup();
  await say("hello");
  for (let n = 1; n <= 9; n++) {
    const name = "item" + n;
    await db
      .add(first("members"), { key: name, name, qty: null, unit: null })
      .run();
    await say("set store " + name + " = Store " + n);
  }
  expect(await say("按商店导出")).toContain("11. 更多商店");
  expect(await say("11")).toContain("12. Store 9");
  expect(await say("11")).toContain("当前菜单");
  expect(await say("0")).toContain("取消");
  expect(first("shopping_exports")).toBeUndefined();
  await say("按商店导出");
  await say("11");
  expect((await get(await say("12"))).text).toBe("item9");
});

it("does not send a pasted private URL to inference or retain its token", async () => {
  const { say, token, env, rows } = setup();
  const sms = await say("按类目导出");
  const t = token(sms);
  env.AI = { run: vi.fn() };
  expect(await say(sms)).toBeUndefined();
  expect(env.AI.run).not.toHaveBeenCalled();
  expect(JSON.stringify(rows("SELECT * FROM messages"))).not.toContain(t);
});

it("leads setup with a copyable Shortcuts prompt in the page language and keeps manual steps and JSON folded", async () => {
  const { db } = setup();
  for (const zh of [true, false]) {
    const res = await exportPage(
      new Request("https://butler.example/export"),
      db,
      zh,
    );
    const html = await res.text();
    expect(
      cspIssues(html, res.headers.get("content-security-policy")!),
    ).toEqual([]);
    expect(html).toContain('href="shortcuts://create-shortcut"');
    expect(html).toContain(zh ? "复制 Prompt" : "Copy prompt");
    expect(html).toContain(zh ? "打开新建快捷指令" : "Open new shortcut");
    expect(html).toMatch(
      zh
        ? /<details id="manual">\s*<summary>手动创建步骤（备用）/
        : /<details id="manual">\s*<summary>Manual steps \(fallback\)/,
    );
    expect(html).toContain('<details id="raw" hidden><summary>JSON · v1');
    // English pages carry no Chinese; Chinese prompts use Chinese phrasing.
    if (!zh) expect(html).not.toMatch(/[㐀-鿿　-〿＀-￯]/);
    const text = prompt(zh);
    for (const word of [
      "Butler Shopping",
      "{origin}/export",
      "POST",
      "JSON",
      "token",
      "version",
      "items",
      "title",
      "marker",
    ])
      expect(text).toContain(word);
    expect(text).toMatch(
      zh
        ? /快捷指令输入[\s\S]*不等于 1[\s\S]*备注包含 marker[\s\S]*已完成[\s\S]*数量为 0/
        : /Shortcut Input[\s\S]*not 1[\s\S]*notes contain marker[\s\S]*completed[\s\S]*number found is 0/,
    );
    if (!zh) expect(text).not.toMatch(/[㐀-鿿]/);

    const page = run(html, { origin: "https://butler.example", hash: "x" });
    expect(page.el("prompt").value).toBe(
      text.replace("{origin}", "https://butler.example"),
    );
    expect(page.el("endpoint").textContent).toBe(
      "https://butler.example/export",
    );
    await page.el("copyPrompt").onclick();
    expect(page.copied).toEqual([page.el("prompt").value]);
    expect(page.el("copyPrompt").textContent).toBe(
      zh ? "已复制 ✓" : "Copied ✓",
    );
    const blocked = run(html, {
      origin: "https://butler.example",
      hash: "x",
      clipboard: false,
    });
    await blocked.el("copyPrompt").onclick();
    expect(blocked.el("prompt").selected).toBe(true);
  }
});

it("shows JSON · v1 only for a non-empty list", async () => {
  const { say, token, db } = setup();
  const html = await (
    await exportPage(new Request("https://butler.example/export"), db, false)
  ).text();
  const open = async (t: string) => {
    const page = run(html, {
      origin: "https://butler.example",
      hash: t,
      fetch: (_url, init) =>
        exportPage(
          new Request("https://butler.example/export", init),
          db,
          false,
        ),
    });
    await page.el("view").onclick();
    return page;
  };
  const empty = await open(
    token(await say("export shopping list by category")),
  );
  expect(empty.el("raw").hidden).toBe(true);
  expect(empty.el("status").textContent).toBe("Your shopping list is empty");
  await say("need milk");
  const full = await open(token(await say("export shopping list by category")));
  expect(full.el("raw").hidden).toBe(false);
  expect(full.el("run").href).toContain(
    "shortcuts://run-shortcut?name=Butler%20Shopping",
  );
});
