import { it, expect, vi } from "vitest";
import { fixture } from "./setup";
import { handle, tick } from "../src/service";
import { parse } from "../src/parser";
import { readExport } from "../src/shopping-export";

async function family() {
  const f = fixture();
  f.env.EXPORT_ORIGIN = "https://trip.example";
  await f.say("need 2 bags of rice");
  await f.say("set store rice = Trader Joe’s");
  await f.say("need milk");
  await f.say("设置商店 牛奶 = Market");
  await f.say("need coffee");
  await f.say("join " + f.first("households").code, "b");
  const state = () =>
    ["shopping", "items", "inv_log"].map((t) => f.rows("SELECT * FROM " + t));
  return { ...f, state };
}

it.each([
  ["我到 Trader Joe’s 了", "zh"],
  ["我刚到了Trader Joe's", "zh"],
  ["到店：缺德舅", "zh"],
  ["I’m at Trader Joe’s", "en"],
  ["I am at TRADER JOES!", "en"],
  ["I arrived at TJ's", "en"],
  ["I've just arrived at trader joe's", "en"],
  ["I just got to TJs", "en"],
])("checks in locally in a single private chat for %s", async (text, lang) => {
  const { say, state, env, sent, first } = await family();
  const before = state(),
    messages = sent().length;
  env.AI = { run: vi.fn() };
  expect(parse(text)).toMatchObject({ intent: "arrive", lang });
  const reply = await say(text);
  expect(reply).toContain(lang === "en" ? "rice 2 bag" : "rice 2袋");
  expect(reply).toContain(lang === "en" ? "1. Claim trip" : "1. 认领采购");
  expect(reply).toContain(lang === "en" ? "2. Export" : "2. 导出");
  expect(reply).not.toMatch(/milk|coffee|Market/);
  expect(first("shopping_trips")).toBeUndefined();
  expect(first("shopping_exports")).toBeUndefined();
  expect(sent()).toHaveLength(messages + 1);
  expect(sent()[0]).toMatchObject({ handle: "a", text: "[private]" });
  expect(state()).toEqual(before);
  expect(env.AI.run).not.toHaveBeenCalled();
});

it("a check-in creates no claim, can use the existing secure filtered export and never checks off an item", async () => {
  const { say, db, state, first } = await family();
  const before = state();
  await say("我到缺德舅了");
  expect(await say("I'm at TJs", "b")).toContain("Claim trip");
  const link = await say("2");
  const url = new URL(link.split("\n").at(-1)!);
  expect(url.pathname).toBe("/export");
  const data = await readExport(db, url.hash.slice(1));
  expect(data).toMatchObject({
    mode: "store",
    store: "Trader Joe's",
    items: [{ name: "rice", quantity: 2, unit: "bag" }],
  });
  expect(await say("2")).toBeUndefined();
  expect(first("shopping_trips")).toBeUndefined();
  expect(state()).toEqual(before);
});

it("only one member wins a race, repeat replies do not renew, others see the claim and cannot cancel it", async () => {
  const { say, rows, first, state, db } = await family();
  const before = state();
  await say("I'm at TJs");
  await say("I’m at trader joe's", "b");
  const result = await Promise.all([say("1"), say("1", "b")]);
  expect(result.filter((t) => t.startsWith("You claimed"))).toHaveLength(1);
  expect(result.filter((t) => t.startsWith("Not claimed"))).toHaveLength(1);
  expect(rows("SELECT * FROM shopping_trips")).toHaveLength(1);
  const claim = first("shopping_trips");
  const owner = claim.handle,
    other = owner === "a" ? "b" : "a";
  expect(await say("1", owner)).toBeUndefined();
  expect(await say("我到缺德舅了", other)).toContain("家人已认领");
  expect(await say("取消认领 缺德舅", other)).toContain("没有认领");
  expect(await say("I'm at TJs", owner)).toContain("0. Release my claim");
  expect(first("shopping_trips")).toEqual(claim);
  expect(state()).toEqual(before);
  expect(await say("0", owner)).toContain("Claim released");
  expect(first("shopping_trips")).toBeUndefined();
  await say("我到 Trader Joe’s 了", other);
  expect(await say("1", other)).toContain("你已认领");
  expect(await say("I'm at TJs", owner)).toContain("Another household");
  Object.assign(db, { now: db.now + 7200 });
  expect(await say("I'm at TJs", owner)).toContain("1. Claim trip");
  expect(await say("1", owner)).toContain("You claimed");
  expect(first("shopping_trips").handle).toBe(owner);
  expect(await say("cancel trip at Trader Joe's", owner)).toContain(
    "Claim released",
  );
  expect(state()).toEqual(before);
});

it("isolates families and stores, including unknown and empty stores, and releases on explicit purchase", async () => {
  const { say, first, rows } = await family();
  await say("need eggs", "c");
  await say("set store eggs = TJs", "c");
  await say("I'm at Trader Joe’s");
  await say("1");
  expect(await say("I'm at market", "b")).toContain("1. Claim trip");
  const other = await say("I'm at TJs", "c");
  expect(other).toContain("eggs");
  expect(other).not.toMatch(/rice|claimed/);
  await say("1", "c");
  expect(rows("SELECT * FROM shopping_trips")).toHaveLength(2);
  expect(await say("I'm at Trader", "b")).toContain("No unbought");
  expect(await say("1", "b")).toBeUndefined();
  expect(first("items")).toBeUndefined();
  await say("bought 2 bags of rice");
  expect(first("items")).toMatchObject({ key: "rice", qty: 2 });
  expect(await say("我到缺德舅了")).toContain("没有指定的待买项");
  expect(rows("SELECT * FROM shopping_trips").map((r) => r.handle)).toEqual([
    "c",
  ]);
  expect(await say("I'm at tjs", "c")).toContain("You claimed");
});

it("doesn't claim after the list changes or outside the correct member, chat, event and time window", async () => {
  const { say, event, db, first, rows } = await family();
  const e = event("I'm at TJs");
  e.data.chat.is_group = true;
  expect(await handle(db, e)).toEqual([]);
  e.data.chat.is_group = false;
  const msg = event("我到 Trader Joe’s 了");
  expect(await handle(db, msg)).toHaveLength(1);
  expect(await handle(db, msg)).toEqual([]);
  expect(await say("1", "b")).toBeUndefined();
  const other = event("1");
  other.data.chat.id = "another";
  expect(await handle(db, other)).toEqual([]);
  await say("设置商店 大米 = Market", "b");
  expect(await say("1")).toContain("未能认领");
  await say("I'm at Market");
  Object.assign(db, { now: db.now + 301 });
  expect(await say("1")).toBeUndefined();
  expect(first("shopping_trips")).toBeUndefined();
  await say("I'm at Market");
  await say("1");
  await say("STOP");
  expect(rows("SELECT * FROM shopping_trips")).toEqual([]);
});

it("prunes expired state without a new check-in or a family broadcast", async () => {
  const { db, say, sent, first, time } = await family();
  await say("I'm at TJs");
  await say("1");
  await say("enable arrival alerts for TJs");
  await say("I'm at TJs", "b");
  const before = sent().length;
  time("2026-12-12 21:00");
  await tick(db);
  expect(sent()).toHaveLength(before);
  for (const table of ["arrival_access", "shopping_trips", "shopping_choices"])
    expect(first(table)).toBeUndefined();
});

it("follows the documented Chinese add, assign, check in, claim and buy conversation", async () => {
  const { say, first } = fixture();
  await say("要买两袋大米");
  expect(await say("设置商店 大米 = Trader Joe’s")).toContain("Trader Joe's");
  expect(await say("我到 Trader Joe’s 了")).toContain("大米 2袋");
  expect(await say("1")).toContain("你已认领");
  expect(first("items")).toBeUndefined();
  await say("买了两袋大米");
  expect(first("shopping")).toBeUndefined();
  expect(first("shopping_trips")).toBeUndefined();
  expect(first("items")).toMatchObject({ key: "rice", qty: 2, unit: "bag" });
});
