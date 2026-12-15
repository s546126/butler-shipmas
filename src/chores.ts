import { type Store, type Member, type Chore, tr } from "./core";
import { extra, phrase, type Lang } from "./locale";
import phrases from "./phrases.json";
import {
  localizedReminder,
  next,
  when,
  describe,
  reminder,
  type Rule,
} from "./schedule";
import type { Parsed } from "./parser";
export function titleFor(c: Chore, l: Lang) {
  for (const [key, zh, en] of [
    ["trash", "倒垃圾", "take out the trash"],
    ["filter", "换滤芯", "change the water filter"],
  ] as const) {
    if (
      [
        zh,
        en,
        ...Object.values(phrases[key]),
        ...(key === "trash" ? ["den Müll"] : []),
      ].includes(c.title)
    )
      return extra(l) ? phrase(l, key) : l === "zh" ? zh : en;
  }
  if (extra(l)) return c.title;
  const translations = [
    ["倒垃圾", "take out the trash"],
    ["换滤芯", "change the water filter"],
    ["交水电费", "pay utility bills"],
    ["换床单", "change the sheets"],
    ["遛狗", "walk the dog"],
    ["吃维生素", "take vitamins"],
    ["关火", "turn off the stove"],
    ["续药", "refill prescription"],
    ["带孩子打疫苗", "take the kids for vaccines"],
  ];
  return (
    translations.find((pair) => pair.includes(c.title.toLowerCase()))?.[
      l === "zh" ? 0 : 1
    ] ?? c.title
  );
}
export async function chores(db: Store, m: Member, p: Parsed) {
  const { lang: l, household_id: h } = m,
    { now } = db;
  if (p.intent === "remind_add") {
    let parsed = extra(l)
      ? localizedReminder(p.text, now, l)
      : reminder(p.text, now);
    if (p.schedule) {
      const normalized = reminder(
        "remind me to do task " + p.schedule.time,
        now,
      );
      if (normalized)
        parsed = { title: p.schedule.title, rule: normalized.rule };
    }
    if (!parsed) return tr(l, "remind_bad");
    const { title, rule } = parsed,
      due = next(rule, now);
    if (!due) return tr(l, "remind_bad");
    await db.run(
      "INSERT INTO chores(household_id,title,rule,lang,next_due,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
      h,
      title,
      JSON.stringify(rule),
      l,
      due,
      m.handle,
      now,
    );
    return tr(l, "remind_ok", {
      title,
      when: describe(rule, l),
      next: when(due, l, now),
    });
  }
  let rows = await db.rows<Chore>(
    "SELECT * FROM chores WHERE household_id=? AND active=1 ORDER BY next_due",
    h,
  );
  if (p.intent === "remind_list")
    return rows.length
      ? [
          tr(l, "remind_list_head"),
          ...rows.map(
            (c) =>
              c.id +
              ". " +
              titleFor(c, l) +
              " · " +
              describe(JSON.parse(c.rule), l) +
              (extra(l)
                ? " · " + phrase(l, "next") + " "
                : l === "zh"
                  ? " · 下次 "
                  : " · next ") +
              when(c.next_due, l, now) +
              (c.pending ? " ❗" : ""),
          ),
          tr(l, "remind_list_foot"),
        ].join("\n")
      : tr(l, "remind_list_empty");
  const done = p.intent === "remind_done",
    arg = p.arg.replace(/^#/, "").trim().toLowerCase();
  if (done)
    rows = rows
      .filter((c) => c.pending)
      .sort((a, b) => b.last_sent - a.last_sent);
  const c = arg
    ? rows.find(
        (c) =>
          String(c.id) === arg ||
          [c.title, titleFor(c, l)].some(
            (t) =>
              t.toLowerCase().includes(arg) || arg.includes(t.toLowerCase()),
          ),
      )
    : done
      ? rows[0]
      : null;
  if (!c) return tr(l, done ? "remind_nothing" : "remind_cancel_none");
  const title = titleFor(c, l);
  if (!done) {
    await db.run("UPDATE chores SET active=0,pending=0 WHERE id=?", c.id);
    return tr(l, "remind_cancel_ok", { title });
  }
  const rule: Rule = JSON.parse(c.rule),
    due =
      rule.kind === "once"
        ? null
        : rule.kind === "interval"
          ? next(rule, now)
          : c.next_due;
  await db.run(
    "UPDATE chores SET active=?,pending=0,nags=0,last_done=?,next_due=? WHERE id=?",
    +!!due,
    now,
    due,
    c.id,
  );
  return tr(l, "remind_done", {
    title,
    next: due
      ? tr(l, "remind_done_next", { when: when(due, l, now) })
      : tr(l, "remind_done_last"),
  });
}
