import { it, expect, vi, afterEach } from "vitest";
import { fixture, local } from "./setup";
import { tick } from "../src/service";
import { stock } from "../src/pantry";
import { DAY } from "../src/core";
afterEach(() => vi.unstubAllGlobals());
it("welcome, purchase, out, no second welcome", async () => {
  const { say, first } = fixture();
  const r = await say("买了2打鸡蛋");
  expect(r).toContain("Butler");
  expect(r).toContain(first("households").code);
  expect(r).toContain("鸡蛋 +24");
  expect(first("items").qty).toBe(24);
  expect(await say("牛奶用完了")).not.toContain("你好");
  expect(first("shopping").key).toBe("milk");
});
it("restocking adds and crosses off", async () => {
  const { say, first } = fixture();
  await say("need milk");
  await say("bought 2 cartons of milk");
  expect(first("shopping")).toBeUndefined();
  expect(await say("bought 1 box of milk")).toContain("now 3 box");
  expect(first("items")).toMatchObject({ qty: 3, unit: "box" });
});
it("depletion and partial use", async () => {
  const { say, first } = fixture();
  await say("we have 3 eggs");
  expect(await say("用了3个鸡蛋")).toContain("加入采购清单");
  expect(first("items")).toBeUndefined();
  expect(first("shopping").key).toBe("egg");
  await say("bought a dozen eggs");
  expect(await say("used 5 eggs")).toContain("7 left");
});
it("switches languages each turn", async () => {
  const { say } = fixture();
  await say("bought 2 bags of rice");
  await say("need dish soap");
  expect(await say("家里还有什么")).toContain("大米 2袋");
  expect(await say("what do we have?")).toContain("rice 2 bag");
  expect(await say("要买什么")).toContain("洗洁精");
  expect(await say("shopping list")).toContain("dish soap");
  expect(await say("帮助")).not.toContain("join");
  expect(await say("help")).not.toMatch(/[一-鿿]/);
});
it("empty states and hints", async () => {
  const { say } = fixture();
  await say("hi");
  for (const [s, r] of [
    ["家里还有什么", "空"],
    ["shopping list", "empty"],
    ["what's for dinner?", "don't know"],
    ["今天吃什么", "点外卖"],
    ["blorp zing", "help"],
    ["嗯嗯这个那个", "帮助"],
    ["加入 ZZZZZZ", "没找到"],
  ])
    expect(await say(s)).toContain(r);
});
it("replaces an impossible menu", async () => {
  const { say } = fixture();
  await say("买了番茄和鸡蛋");
  expect(await say("今天吃什么")).toContain("番茄炒蛋");
  await say("tomatoes are gone");
  await say("eggs are gone");
  await say("bought rice");
  const r = await say("what's for dinner?");
  expect(r).toContain("rice");
  expect(r).toContain("added to the shopping list");
  expect(r).not.toContain("tomato & egg");
});
it("check and remove, clear", async () => {
  const { say, first } = fixture();
  await say("bought cheese");
  expect(await say("do we have cheese?")).toContain("Yes");
  expect(await say("do we have milk?")).toContain("need milk");
  await say("need milk");
  expect(await say("do we have milk?")).toContain(
    "already on the shopping list",
  );
  await say("不用买牛奶了");
  expect(first("shopping")).toBeUndefined();
  await say("need milk, eggs and bread");
  expect(await say("清空清单")).toContain("3");
  expect(first("shopping")).toBeUndefined();
});
it("family merge and shared stock", async () => {
  const { say, first } = fixture();
  await say("bought eggs");
  const code = first("households").code;
  expect(await say("join " + code)).toContain("already");
  await say("bought bread", "b");
  expect(await say("join " + code.toLowerCase(), "b")).toContain("2 members");
  expect(await say("inventory")).toContain("bread");
  await say("out of eggs", "b");
  expect(await say("shopping list")).toContain("eggs");
  expect(await say("邀请码")).toContain("2");
});
it("rate from usage and historical cycles", async () => {
  const { say, db } = fixture();
  await say("bought 2 dozen eggs");
  db.now += DAY;
  await say("used 4 eggs");
  db.now += DAY;
  const r = await say("used 4 eggs");
  expect(r).toContain("16 left");
  expect(r).toContain("~4 days");
  expect(await say("鸡蛋还能吃几天")).toContain("约4天");
  expect(await say("家里还有什么")).toContain("鸡蛋 16（约4天）");
  for (let i = 0; i < 2; i++) {
    await say("bought milk");
    db.now += 6 * DAY;
    await say("out of milk");
  }
  await say("bought milk");
  db.now += 4 * DAY;
  expect((await stock(db, 1)).get("milk")).toMatchObject({
    days: 2,
    rate: false,
  });
  expect(await say("how long will the milk last")).toContain("past restocks");
});
it("insufficient history and bare purchase", async () => {
  const { say } = fixture();
  await say("bought cheese");
  expect(await say("how long will the cheese last")).toContain(
    "not enough history",
  );
  expect(await say("what's running low")).toContain("Not enough history");
  expect(await say("酸菜包一包")).toContain("酸菜包 +1包");
});
it("expiring first, stable until swap", async () => {
  const { say, db, first } = fixture();
  await say("bought 6 eggs, 3 tomatoes, rice and some chicken");
  db.now += DAY;
  const r = await say("what's for dinner?"),
    id = first("menus").recipe;
  expect(r).toContain("chicken");
  expect(await say("what's for dinner?")).toBe(r);
  await say("another");
  expect(first("menus").recipe).not.toBe(id);
});
it("missing ingredients and links", async () => {
  const { say, first } = fixture();
  await say("bought beef and 3 potatoes");
  const r = await say("今天吃什么");
  for (const s of ["土豆炖牛肉", "缺洋葱", "instacart.com/store/s?k=onions"])
    expect(r).toContain(s);
  expect(first("shopping").key).toBe("onion");
});
it("week plan subtracts inventory", async () => {
  const { say, first, rows } = fixture();
  await say("买了12个鸡蛋、4个番茄、大米、面条和青菜");
  expect((await say("本周菜单")).match(/^周/gm)).toHaveLength(7);
  expect(new Set(JSON.parse(first("week_plans").recipes)).size).toBe(7);
  const r = await say("按菜单买菜");
  expect(r).toContain("已扣掉库存");
  expect(r).toContain("instacart.com");
  expect(rows("SELECT * FROM shopping WHERE key='rice'")).toHaveLength(0);
});
it("migration preserves v1 data", async () => {
  const { say, first } = fixture(true);
  expect(await say("家里还有什么")).toContain("鸡蛋 12");
  expect(first("households").briefing).toBe(1);
  expect(first("members").last_inbound_at).toBeTruthy();
});
it("weekly reminder for each member, once, in their language", async () => {
  const { say, time, db, first, sent } = fixture();
  expect(await say("每周二晚8点提醒倒垃圾")).toContain(
    "下次 12月15日周二 20:00",
  );
  await say("join " + first("households").code, "b");
  time("2026-12-15 19:59");
  const before = sent().length;
  await tick(db);
  expect(sent()).toHaveLength(before);
  time("2026-12-15 20:00");
  await tick(db);
  await tick(db);
  expect(sent()).toHaveLength(before + 2);
  const r = sent().slice(0, 2);
  expect(r.find((x) => x.handle === "a").text).toContain("倒垃圾");
  expect(r.find((x) => x.handle === "b").text).toContain("take out the trash");
  expect(await say("好了")).toMatch(/已完成「倒垃圾」.*12月22日/);
});
it("interval nag resets from completion", async () => {
  const { say, time, db, first, sent } = fixture();
  await say("滤芯3个月一换");
  expect(first("chores").next_due).toBe(local("2027-03-12 09:00"));
  time("2027-03-12 09:00");
  await say("你好");
  await tick(db);
  expect(sent()[0].text).toContain("换滤芯");
  time("2027-03-13 09:00");
  await tick(db);
  expect(first("chores").nags).toBe(1);
  time("2027-03-13 10:00");
  expect(await say("换好了")).toContain("6月13日");
  expect(first("chores").next_due).toBe(local("2027-06-13 09:00"));
});
it("list and cancel by id or title", async () => {
  const { say } = fixture();
  await say("明天下午3点提醒带孩子打疫苗");
  await say("每月1号提醒交水电费");
  const list = await say("提醒列表");
  expect(list).toContain("带孩子打疫苗");
  expect(list).toContain("每月1号");
  expect(await say("取消提醒 1")).toContain("已取消");
  expect(await say("取消交水电费提醒")).toContain("已取消");
  expect(await say("提醒列表")).toContain("还没有提醒");
  expect(await say("done")).toContain("Okay");
  expect(await say("提醒我那个事")).toContain("没看懂");
});
it("one-off stops after two nags", async () => {
  const { say, db, first } = fixture();
  await say("remind me in 20 minutes to call home");
  db.now += 1200;
  for (let i = 0; i < 3; i++) {
    await tick(db);
    db.now += DAY;
  }
  expect(first("chores").active).toBe(0);
});
async function brief() {
  const f = fixture();
  await f.say("bought 12 eggs and 3 tomatoes");
  f.db.now += DAY;
  await f.say("used 6 eggs");
  return f;
}
it("morning window, low items, once, mock log", async () => {
  const { time, db, sent, rows } = await brief();
  time("2026-12-14 07:59");
  await tick(db);
  expect(sent()).toHaveLength(2);
  time("2026-12-14 08:00");
  await tick(db);
  for (const s of [
    "Today:",
    "Running low: eggs",
    "instacart.com/store/s?k=eggs",
  ])
    expect(sent()[0].text).toContain(s);
  expect(sent()[0].status).toBe("mock");
  expect(rows("SELECT * FROM shopping WHERE key='egg'")).toHaveLength(1);
  time("2026-12-14 09:00");
  await tick(db);
  time("2026-12-15 13:00");
  await tick(db);
  expect(sent()).toHaveLength(3);
});
it("briefing off, inactive and opted out", async () => {
  const { say, time, db, sent } = await brief();
  await say("briefing off");
  time("2026-12-14 08:00");
  await tick(db);
  await say("briefing on");
  time("2026-12-23 08:00");
  await tick(db);
  await say("hi");
  await say("STOP");
  time("2026-12-24 08:00");
  await tick(db);
  expect(sent().filter((x) => x.text.includes("☀️"))).toHaveLength(0);
});
it("briefing language follows latest text of each member", async () => {
  const { say, time, db, sent, first } = await brief();
  await say("join " + first("households").code, "b");
  await say("库存", "b");
  time("2026-12-14 08:00");
  await tick(db);
  const briefs = sent().filter((x) => x.text.includes("☀️"));
  expect(briefs.find((x) => x.handle === "b").text).toContain("家庭早报");
  expect(briefs.find((x) => x.handle === "a").text).not.toMatch(/[一-鿿]/);
});
it("combines repeated stock entries in one message and across shared purchases", async () => {
  const { say, first } = fixture();
  await say("bought 2 eggs and 3 eggs");
  expect(first("items").qty).toBe(5);
  await say("join " + first("households").code, "b");
  await Promise.all([say("bought 4 eggs"), say("bought 1 egg", "b")]);
  expect(first("items").qty).toBe(10);
  await say("used 2 eggs and 3 eggs");
  expect(first("items").qty).toBe(5);
});
it("separates predicted shortages from explicit shopping entries", async () => {
  const { say, rows, db } = fixture();
  await say("bought 6 eggs");
  db.now += DAY;
  await say("used 4 eggs");
  await say("need rice");
  const r = await say("哪些要买");
  expect(r).toContain("大米");
  expect(r).toContain("两天内");
  expect(r).toContain("鸡蛋 2");
  expect(rows("SELECT key FROM shopping")).toEqual([{ key: "rice" }]);
  await say("要买鸡蛋");
  expect(await say("采购清单")).not.toContain("两天内");
});
