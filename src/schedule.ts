import { extra, duration, phrase, type Extra } from "./locale";
import { DateTime } from "luxon";
import { rx, num, field, type Lang } from "./core";
import rules from "./rules.json";
export const local = (ts: number) =>
  DateTime.fromSeconds(ts, { zone: "America/Los_Angeles", locale: "en-US" });
type Repeat =
  | { kind: "daily" }
  | { kind: "weekly"; weekdays: number[] }
  | { kind: "monthly"; day: number }
  | { kind: "interval"; every: number; unit: string };
export type Rule =
  { kind: "once"; at: number } | (Repeat & { hour: number; minute: number });
export function next(r: Rule, now: number) {
  if (r.kind === "once") return r.at > now ? r.at : null;
  const start = local(now),
    hm = { hour: r.hour, minute: r.minute, second: 0, millisecond: 0 };
  if (r.kind === "interval")
    return start
      .plus({ [r.unit]: r.every })
      .set(hm)
      .toSeconds();
  for (let i = 0; i <= 7; i++) {
    let date = start.plus({ days: i });
    if (r.kind === "monthly") {
      const base = start.startOf("month").plus({ months: i });
      date = base.set({ day: Math.min(base.daysInMonth!, r.day) });
    }
    if (r.kind === "weekly" && !r.weekdays.includes(date.weekday - 1)) continue;
    const at = date.set(hm).toSeconds();
    if (at > now) return at;
  }
  return null;
}
const periods: Record<string, number> = {
  早上: 8,
  早晨: 8,
  上午: 9,
  中午: 12,
  下午: 15,
  傍晚: 18,
  晚上: 20,
  夜里: 21,
  明晚: 20,
  今晚: 20,
  明早: 8,
  morning: 8,
  noon: 12,
  afternoon: 15,
  evening: 19,
  night: 20,
  tonight: 20,
};
const units: Record<string, string> = {
  天: "days",
  周: "weeks",
  星期: "weeks",
  礼拜: "weeks",
  月: "months",
  年: "years",
  分钟: "minutes",
  小时: "hours",
};
export function reminder(
  text: string,
  ts: number,
): { title: string; rule: Rule } | null {
  const now = local(ts),
    zh = rx.CJK.test(text),
    s = text.toLowerCase();
  const time = zh
    ? s.match(rx.ZH_TIME)
    : (s.match(rx.EN_TIME) ?? s.match(rx.EN_AT));
  const period = !time ? s.match(zh ? rx.ZH_PERIOD_ONLY : rx.EN_PERIOD) : null;
  let hour = period ? periods[period[1]] : 9,
    minute = 0;
  if (time) {
    hour = num(time[zh ? 2 : 1]);
    const mm = time[zh ? 3 : 2]?.replace("分", "").trim();
    minute = mm === "半" ? 30 : mm ? num(mm) : 0;
    const tag = zh ? time[1] : time[3]?.replaceAll(".", "");
    if (
      hour < 12 &&
      (/^(下午|傍晚|晚上|晚|夜里|夜间|pm)$/.test(tag) ||
        (tag === "中午" && hour < 11) ||
        (!zh && !tag && hour >= 1 && hour <= 6))
    )
      hour += 12;
    if (tag === "am" && hour === 12) hour = 0;
  }
  if (!(hour >= 0 && hour < 24 && minute >= 0 && minute < 60)) return null;
  let match: RegExpMatchArray | null = null,
    verb = "";
  const test = (re: RegExp) => (match = s.match(re));
  let rule: Repeat | undefined, at: DateTime | undefined, m;
  const weekday = now.weekday - 1,
    wd = (w: string) => field<number>(rules.wd, w.slice(0, 3))!;
  if (test(zh ? rx.ZH_WORKDAYS : rx.EN_WEEKDAYS))
    rule = { kind: "weekly", weekdays: [0, 1, 2, 3, 4] };
  else if ((m = test(zh ? rx.ZH_MONTHLY : rx.EN_MONTHLY))) {
    const day = num(m[1] || m[2]);
    if (!(day > 0)) return null;
    rule = { kind: "monthly", day: Math.min(31, day) };
  } else if (
    (m = test(zh ? rx.ZH_WEEKLY : rx.EN_WEEKLY)) &&
    (zh || !m[0].startsWith("on") || m[1].endsWith("s"))
  ) {
    const days = new Set<number>();
    if (zh) {
      if (m[1] === "末") days.add(5).add(6);
      for (const [, a, b] of m[1].matchAll(
        /([一二三四五六日天])\s*(?:[到至~-]\s*(?:周|星期|礼拜)?\s*([一二三四五六日天]))?/g,
      ))
        for (let i = wd(a); i <= wd(b || a); i++) days.add(i);
    } else
      for (const w of m[1].match(/[a-z]+/g) ?? [])
        if (w !== "and") days.add(wd(w));
    if (!days.size) return null;
    rule = { kind: "weekly", weekdays: [...days].sort() };
  } else if (test(zh ? rx.ZH_DAILY : rx.EN_DAILY)) rule = { kind: "daily" };
  else if (
    (m = zh
      ? (test(rx.ZH_INTERVAL_TAIL) ?? test(rx.ZH_INTERVAL))
      : test(rx.EN_INTERVAL))
  ) {
    let every = m[1] ? num(m[1]) : 1,
      unit = units[m[2]] ?? m[2] + "s";
    const tail = m[0].match(/一(换|洗|修|检查|查|交|付)|换一次/);
    verb = tail?.[1] ?? (tail ? "换" : "");
    if (every === 0.5) {
      every = unit === "months" ? 2 : unit === "years" ? 6 : 1;
      unit = unit === "months" ? "weeks" : unit === "years" ? "months" : unit;
    }
    if (!(every > 0 && every < 10000)) return null;
    rule =
      !verb && every === 1 && unit === "days"
        ? { kind: "daily" }
        : !verb && every === 1 && unit === "weeks"
          ? { kind: "weekly", weekdays: [weekday] }
          : { kind: "interval", every, unit };
  } else if (!zh && (m = test(rx.EN_INTERVAL_WORD)))
    rule =
      m[1] === "weekly"
        ? { kind: "weekly", weekdays: [weekday] }
        : m[1] === "monthly"
          ? { kind: "monthly", day: now.day }
          : { kind: "interval", every: 1, unit: "years" };
  else {
    const today = now.startOf("day").set({ hour, minute });
    if ((m = test(zh ? rx.ZH_IN : rx.EN_IN))) {
      const n = num(m[1]);
      if (!Number.isFinite(n)) return null;
      at = now.plus({ [units[m[2]] ?? m[2] + "s"]: n });
    } else if ((m = test(zh ? rx.ZH_RELDAY : rx.EN_RELDAY))) {
      at = today.plus({
        days: m[1] === "后天" ? 2 : /明|tomorrow/.test(m[1]) ? 1 : 0,
      });
      if (!time && !period) at = at.set({ hour: periods[m[1]] ?? hour });
    } else if (zh && (m = test(rx.ZH_NEXT_WD))) {
      let delta = wd(m[2]) - weekday;
      if (delta < 0 || m[1]?.startsWith("下")) delta += 7;
      at = today.plus({ days: delta });
      if (at <= now) at = at.plus({ days: 7 });
    } else if ((m = test(zh ? rx.ZH_DATE : rx.EN_DATE))) {
      const month = zh
          ? m[1]
            ? num(m[1])
            : now.month
          : field<number>(rules.months, m[1].slice(0, 3)),
        day = num(m[2]);
      if (!month || !day) return null;
      at = today.set({ month, day });
      if (at <= now) at = at.plus(m[1] ? { years: 1 } : { months: 1 });
    } else if (time || period)
      at = today <= now ? today.plus({ days: 1 }) : today;
  }
  const used = [match, time, period] as (RegExpMatchArray | null)[];
  let title = [...text.split("")]
    .map((c, i) =>
      used.some((a) => a && i >= a.index! && i < a.index! + a[0].length)
        ? " "
        : c,
    )
    .join("");
  title = title
    .replace(new RegExp((zh ? rx.ZH_NOISE : rx.EN_NOISE).source, "gi"), " ")
    .replace(/[，,。.!！~～:：]+/g, " ")
    .trim();
  title = zh
    ? title.replace(/\s+/g, "").replace(/^(在|于|的|去|到时)|[的了]+$/g, "")
    : title
        .replace(/\b(at|on|in|every|each|the|of)$/i, "")
        .replace(/^(to|about|that)\s+/i, "")
        .replace(/\s+/g, " ")
        .trim();
  if (!title) return null;
  if (verb && !title.startsWith(verb)) title = verb + title;
  return rule
    ? { title, rule: { ...rule, hour, minute } }
    : at?.isValid
      ? { title, rule: { kind: "once", at: at.toSeconds() } }
      : null;
}
export function when(ts: number, l: Lang, now: number) {
  if (extra(l)) return local(ts).setLocale(l).toFormat("ccc d LLL HH:mm");
  const d = local(ts),
    delta = d.startOf("day").diff(local(now).startOf("day"), "days").days;
  return (
    ((l === "zh" ? ["今天", "明天", "后天"] : ["today", "tomorrow"])[delta] ??
      (l === "zh"
        ? d.toFormat("M月d日周") + "一二三四五六日"[d.weekday - 1]
        : d.toFormat("ccc LLL d"))) +
    " " +
    d.toFormat("HH:mm")
  );
}
export function describe(r: Rule, l: Lang) {
  const z = l === "zh";
  if (r.kind === "once")
    return local(r.at)
      .setLocale(l)
      .toFormat(z ? "M月d日 HH:mm" : "LLL d HH:mm");
  const hm =
    " " + [r.hour, r.minute].map((x) => String(x).padStart(2, "0")).join(":");
  if (extra(l)) {
    if (r.kind === "interval")
      return phrase(l, "every") + ": " + duration(l, r.every, r.unit) + hm;
    if (r.kind === "weekly")
      return (
        phrase(l, "weekly") +
        " " +
        r.weekdays.map((n) => weekdays[l][n]).join(", ") +
        hm
      );
    return phrase(l, r.kind) + (r.kind === "monthly" ? " " + r.day : "") + hm;
  }
  switch (r.kind) {
    case "daily":
      return (z ? "每天" : "daily at") + hm;
    case "weekly":
      return (
        (z ? "每周" : "every ") +
        r.weekdays
          .map((i) =>
            z
              ? "一二三四五六日"[i]
              : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i],
          )
          .join(z ? "、" : "/") +
        hm
      );
    case "monthly":
      return (z ? "每月" + r.day + "号" : "monthly on day " + r.day) + hm;
    case "interval":
      return (
        (z
          ? "每" +
            r.every +
            (
              {
                days: "天",
                weeks: "周",
                months: "个月",
                years: "年",
              } as Record<string, string>
            )[r.unit]
          : "every " + r.every + " " + r.unit) + hm
      );
  }
}

const weekdays = {
  es: [
    "lunes",
    "martes",
    "miércoles",
    "jueves",
    "viernes",
    "sábado",
    "domingo",
  ],
  fr: ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
  de: [
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonntag",
  ],
  ar: ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"],
  ja: ["月曜", "火曜", "水曜", "木曜", "金曜", "土曜", "日曜"],
  ko: ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일"],
};
export function localizedReminder(
  text: string,
  ts: number,
  l: Extra,
): { title: string; rule: Rule } | null {
  const s = text
    .normalize("NFKC")
    .replace(/[٠-٩]/g, (n) => String(n.charCodeAt(0) - 1632))
    .replace(/[ً-ٟ]/g, "")
    .trim();
  const relative = s.match(
    /(?:en |dans |in |بعد )?(\d+)\s*(minutos?|minutes?|minuten|دقائق|دقيقة|分後|분 후)/i,
  );
  const time = s.match(
    /(?:a las? |à |um |الساعة )?(\d{1,2})(?::(\d\d))?\s*(?:uhr|h|時(?:半|(\d+)分)?に?|시(?: (\d+)분)?에?)?/i,
  );
  const tomorrow = s.match(/mañana|demain|morgen|غدا|明日|내일/i);
  const daily = s.match(
    /todos los días|chaque jour|jeden tag|täglich|كل يوم|毎日|매일/i,
  );
  const day = weekdays[l].findIndex((w) => s.toLowerCase().includes(w));
  if (!relative && !tomorrow && !time && !daily && day < 0) return null;
  const hour = time && !relative ? Number(time[1]) : 9,
    minute = Number(
      time?.[2] ??
        time?.[3] ??
        time?.[4] ??
        (time?.[0].includes("半") ? 30 : 0),
    );
  if (hour > 23 || minute > 59) return null;
  let title = s
    .replace(relative?.[0] ?? time?.[0] ?? "", " ")
    .replace(tomorrow?.[0] ?? "", " ")
    .replace(daily?.[0] ?? "", " ");
  if (day >= 0)
    title = title.replace(
      new RegExp(weekdays[l][day] + (l === "ja" ? "日?" : ""), "i"),
      " ",
    );
  title = title
    .replace(
      /recu[eé]rdame|rappelle.moi|erinnere mich|ذكرني|を?リマインドして|知らせて|알려 ?줘|毎週|매주|كل |cada |chaque |jeden /gi,
      " ",
    )
    .trim()
    .replace(/^(de |an |que |a |ب(?=إ))/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title) return null;
  if (day >= 0)
    return { title, rule: { kind: "weekly", weekdays: [day], hour, minute } };
  if (daily) return { title, rule: { kind: "daily", hour, minute } };
  let at = local(ts).startOf("day").set({ hour, minute });
  if (tomorrow || at.toSeconds() <= ts) at = at.plus({ days: 1 });
  return {
    title,
    rule: {
      kind: "once",
      at: relative ? ts + Number(relative[1]) * 60 : at.toSeconds(),
    },
  };
}
