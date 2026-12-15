import { it, expect } from "vitest";
import { fixture, local } from "./setup";
import { parse } from "../src/parser";
import { tick } from "../src/service";
import { detect, extra, type Lang } from "../src/locale";
import { language } from "../src/index";
import languages from "../src/languages.json";
import copy from "../src/page.json";
import messages from "../src/messages.json";
import translations from "../src/translations.json";
import catalog from "../src/catalog.json";
import { readFileSync } from "node:fs";
const locales = Object.keys(languages) as Lang[];
const greetings = {
  en: "Hi",
  zh: "你好",
  es: "Hola",
  ja: "こんにちは",
  ko: "안녕하세요",
  ar: "مرحبا",
  fr: "Bonjour",
  de: "Hallo",
};
it.each(locales)("localized HTML, metadata and chat: %s", (l) => {
  expect(language(l.toUpperCase() + "-XX,en;q=0.5")).toBe(l);
  const html = readFileSync("public/" + l + ".html", "utf8");
  expect(html.match(/<option /g)).toHaveLength(8);
  expect(/<html\b[^>]*dir="rtl"/.test(html)).toBe(l === "ar");
  expect(html).toContain("<title>" + copy.title[l] + "</title>");
  expect(html).toContain('property="og:title" content="' + copy.title[l] + '"');
  expect(html).toContain(
    'property="og:description" content="' + copy.lead[l] + '"',
  );
  const chat = html
    .split('<div class="chat">')[1]
    .split("</div></div></div>")[0];
  for (const row of [
    copy.buy,
    copy.bought,
    copy.use,
    copy.used,
    copy.remind,
    copy.set,
    copy.brief,
    copy.order,
    copy.ordered,
  ])
    expect(chat).toContain(row[l]);
});
it.each(locales)("all illustrated commands are understood: %s", (l) => {
  const map = { buy: "bought", use: "used", remind: "remind_add" };
  for (const k of [
    "buy",
    "use",
    "remind",
    "order",
    "inventory",
    "out",
    "lasts",
    "need",
    "shopping",
    "recipe",
    "swap",
    "menu_week",
    "plan_shop",
    "takeout",
    "remind_list",
    "remind_done",
    "remind_cancel",
    "briefing_off",
    "briefing_on",
    "invite",
    "join",
    "help",
  ]) {
    const text = copy[k][l];
    expect(parse(text), text).toMatchObject({ lang: l, intent: map[k] ?? k });
  }
});
it.each(locales)("household flow and scheduled language: %s", async (l) => {
  const { say, first, time, db, sent, rows } = fixture();
  expect(detect(greetings[l])).toBe(l);
  expect(await say(greetings[l])).toContain(first("households").code);
  await say(copy.buy[l]);
  expect(rows("select key,qty from items order by key")).toEqual([
    { key: "egg", qty: 12 },
    { key: "tomato", qty: 3 },
  ]);
  await say(copy.use[l]);
  expect(first("items").qty).toBe(8);
  const meal = await say(copy.recipe[l]);
  expect(meal).toContain(
    extra(l)
      ? translations.recipes.tomato_egg[l]
      : catalog.recipes.tomato_egg[l === "zh" ? 0 : 1],
  );
  await say(copy.remind[l]);
  expect(first("chores")?.next_due).toBe(local("2026-12-13 20:00"));
  await say("hi");
  await say(greetings[l]);
  expect(first("members").lang).toBe(l);
  time("2026-12-13 08:01");
  await tick(db);
  expect(sent()[0].text).toContain(messages.menu_today[l].split("{")[0]);
  time("2026-12-13 20:00");
  await tick(db);
  expect(sent()[0].text).toContain(messages.remind_fire[l].split("{")[0]);
  expect(sent()[0].text).not.toContain("{title}");
});
it("keeps unknown texts and unsupported browsers in English", () => {
  expect(detect("xyz 123")).toBe("en");
  expect(language("it-IT,en;q=0.8")).toBe("en");
  for (const k of ["welcome", "help", "invite", "join_bad"])
    expect(messages[k].zh).not.toMatch(/join/i);
});
it("covers all known items, units and dishes", () => {
  expect(Object.keys(translations.names)).toEqual(Object.keys(catalog.names));
  expect(Object.keys(translations.recipes)).toEqual(
    Object.keys(catalog.recipes),
  );
  expect(Object.keys(translations.units)).toEqual(Object.keys(catalog.labels));
  expect(Object.keys(translations.dishes)).toEqual(
    catalog.takeout.map((x) => x[2]),
  );
});
it.each([
  ["Necesito dos botellas de leche", "es", "need", "milk", 2],
  ["J'ai acheté deux douzaines d'œufs", "fr", "bought", "egg", 24],
  ["Ich habe sechs Eier gekauft", "de", "bought", "egg", 6],
  ["卵を6個買いました", "ja", "bought", "egg", 6],
  ["계란 6개 샀어요", "ko", "bought", "egg", 6],
  ["اشتريت ٦ بيضات", "ar", "bought", "egg", 6],
  ["bought bread plus 6 eggs", "en", "bought", "bread", null],
])("recognizes %s", (s, lang, intent, key, qty) => {
  const p = parse(String(s));
  expect(p).toMatchObject({ lang, intent });
  expect(p.items[0]).toMatchObject({ key, qty });
});
it.each([
  ["use DoorDash", "en"],
  ["Bonjour, comment ça va ?", "fr"],
  ["¿Qué tal?", "es"],
  ["Wie geht es dir?", "de"],
  ["冷蔵庫に何がある？", "ja"],
  ["أهلاً وسهلاً", "ar"],
  ["안녕하세요!", "ko"],
  ["我想吃火锅", "zh"],
])("detects %s", (s, l) => expect(detect(s)).toBe(l));
it("replies to each member in the last language used across a shared pantry", async () => {
  const { say, first, sent, time, db } = fixture();
  await say("买了12个鸡蛋和3个番茄");
  const code = first("households").code;
  await say("Unirse " + code, "b");
  await say("明晚8点提醒倒垃圾");
  await say("Bonjour");
  time("2026-12-13 08:00");
  await tick(db);
  expect(sent().find((x) => x.handle === "a").text).toContain("œufs");
  expect(sent().find((x) => x.handle === "b").text).toContain("huevos");
  time("2026-12-13 20:00");
  await tick(db);
  expect(sent().find((x) => x.handle === "a").text).toContain(
    "sortir les poubelles",
  );
  expect(sent().find((x) => x.handle === "b").text).toContain(
    "sacar la basura",
  );
});
