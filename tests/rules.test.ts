import { it, expect } from "vitest";
import { parse } from "../src/parser";
import { reminder, next } from "../src/schedule";
import { local } from "./setup";
import cases from "./cases.json";
it.each(cases.items)("%s", (text, intent, items) => {
  const p = parse(String(text));
  expect(p.intent).toBe(intent);
  expect(p.items.map((i) => [i.key, i.qty, i.unit])).toEqual(items);
});
it.each(cases.intents)("%s intent", (s, k) => expect(parse(s).intent).toBe(k));
it.each(["join ABC123", "JOIN abc123", "加入 abc123", "join: ABC123"])(
  "%s code",
  (s) => expect(parse(s)).toMatchObject({ intent: "join", arg: "ABC123" }),
);
it("language and salmon", () => {
  expect(parse("买了三文鱼")).toMatchObject({
    lang: "zh",
    items: [{ key: "salmon", qty: null }],
  });
  expect(parse("out of milk").lang).toBe("en");
});
const now = local("2026-12-12 12:30");
it.each(cases.recurring)("%s schedule", (s, title, rule) =>
  expect(reminder(String(s), now)).toEqual({ title, rule }),
);
it.each([
  ["明天下午3点提醒带孩子打疫苗", "带孩子打疫苗", "2026-12-13 15:00"],
  ["12月20日提醒续药", "续药", "2026-12-20 09:00"],
  ["30分钟后提醒关火", "关火", "2026-12-12 13:00"],
  [
    "remind me tomorrow at 3pm to take the kids for vaccines",
    "take the kids for vaccines",
    "2026-12-13 15:00",
  ],
  [
    "remind me in 20 minutes to turn off the oven",
    "turn off the oven",
    "2026-12-12 12:50",
  ],
])("%s once", (s, title, when) =>
  expect(reminder(s, now)).toEqual({
    title,
    rule: { kind: "once", at: local(when) },
  }),
);
it("next date, exact boundary, month end, DST", () => {
  const r = { kind: "weekly" as const, weekdays: [1], hour: 20, minute: 0 };
  const t = next(r, now)!;
  expect(t).toBe(local("2026-12-15 20:00"));
  expect(next(r, t)).toBe(local("2026-12-22 20:00"));
  expect(
    next(
      { kind: "monthly", day: 31, hour: 9, minute: 0 },
      local("2027-01-31 10:00"),
    ),
  ).toBe(local("2027-02-28 09:00"));
  expect(
    next({ kind: "daily", hour: 9, minute: 0 }, local("2027-03-13 10:00")),
  ).toBe(local("2027-03-14 09:00"));
});
it.each([
  ["用熊猫点", "takeout", "hungrypanda"],
  ["用饭团点饺子", "takeout", "fantuan"],
  ["order dinner on uber eats", "takeout", "ubereats"],
  ["用doordash买菜", "order", "doordash"],
  ["下单 用 uber eats", "order", "ubereats"],
  ["用熊猫买菜", "order", "hungrypanda"],
  ["想吃螺蛳粉", "takeout", ""],
  ["craving pad thai", "takeout", ""],
  ["今天想吃点什么", "recipe", ""],
])("%s route", (s, intent, arg) =>
  expect(parse(s)).toMatchObject({ intent, arg }),
);
