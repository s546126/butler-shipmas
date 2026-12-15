import { reporterKey, purchaseStatement } from "./family-purchases";
import { extra, phrase, duration, translated } from "./locale";
import {
  type Member,
  type Store,
  type Item,
  type Lang,
  DAY,
  field,
  tr,
  label,
  name,
  qty,
} from "./core";
import type { Parsed } from "./parser";
import data from "./catalog.json";
interface Log extends Item {
  at: number;
  kind: string;
}
export function estimate(i: Item, history: Log[], now: number) {
  const recent = history.filter((e) => now - e.at <= 60 * DAY);
  const used = recent.reduce(
    (n, e) => n + (e.kind === "used" && e.unit === i.unit ? (e.qty ?? 0) : 0),
    0,
  );
  const shelf = field<number>(data.shelf, i.key);
  const expires =
    shelf && i.bought_at ? shelf - (now - i.bought_at) / DAY : Infinity;
  if (used && i.qty != null)
    return {
      expires,
      days: (i.qty * Math.max(1, (now - recent[0].at) / DAY)) / used,
      rate: true,
    };
  let last: number | undefined,
    start: number | undefined,
    sum = 0,
    count = 0;
  for (const e of history) {
    if (["bought", "have"].includes(e.kind)) start = last = e.at;
    if (e.kind === "out" && start != null) {
      if (e.at - start >= DAY / 4) {
        sum += (e.at - start) / DAY;
        count++;
      }
      start = undefined;
    }
  }
  return {
    expires,
    days:
      count && last != null
        ? Math.max(0, sum / count - (now - last) / DAY)
        : Infinity,
    rate: false,
  };
}
export async function stock(db: Store, h: number) {
  const [all, logs] = await db.batch([
    db.stmt(
      "SELECT * FROM items WHERE household_id=? ORDER BY updated_at DESC",
      h,
    ),
    db.stmt(
      "SELECT * FROM inv_log WHERE household_id=? AND at>=? ORDER BY at,id",
      h,
      db.now - 365 * DAY,
    ),
  ]);
  const history = new Map<string, Log[]>();
  for (const e of logs.results as unknown as Log[]) {
    if (!history.has(e.key)) history.set(e.key, []);
    history.get(e.key)!.push(e);
  }
  return new Map(
    (all.results as unknown as Item[]).map((i) => [
      i.key,
      { ...i, ...estimate(i, history.get(i.key) ?? [], db.now) },
    ]),
  );
}
export type Stock = Awaited<ReturnType<typeof stock>>;
export function days(n: number, l: Lang) {
  if (!isFinite(n)) return "";
  if (extra(l))
    return (n < 1 ? "<" : "≈") + duration(l, Math.max(1, Math.round(n)));
  if (n < 1) return l === "zh" ? "不到1天" : "<1 day";
  const d = Math.round(n);
  return l === "zh" ? "约" + d + "天" : "~" + d + (d === 1 ? " day" : " days");
}
export async function pantry(db: Store, m: Member, p: Parsed) {
  const { lang: l, household_id: h, handle } = m,
    z = l === "zh",
    sep = z ? "、" : ", ",
    { intent: k, items } = p;
  const print = (i: Item) => label(i, l),
    show = (i: Item) => name(i.key, l, i.name);
  const par = (s: string) => (!s ? "" : z ? "（" + s + "）" : " (" + s + ")");
  if (k === "clear_list")
    return tr(l, "clear", {
      n: await db.run("DELETE FROM shopping WHERE household_id=?", h),
    });
  if (k === "shopping") {
    const [list, pantryStock] = await Promise.all([
      db.shopping(h),
      stock(db, h),
    ]);
    const listed = new Set(list.map((i) => i.key));
    const available = [...pantryStock.values()];
    const low = available
      .filter((i) => !listed.has(i.key) && i.days <= 2)
      .sort((a, b) => a.days - b.days)
      .slice(0, 4);
    const summary = list.length
      ? [
          tr(l, "list_head"),
          ...list.slice(0, 25).map((i) => "• " + print(i)),
          ...(list.length > 25 ? ["… +" + (list.length - 25)] : []),
          tr(l, "list_tail"),
        ].join("\n")
      : tr(l, "list_empty");
    if (low.length)
      return (
        summary +
        "\n" +
        tr(l, "restock_soon", { items: low.map(print).join(sep) })
      );
    if (!list.length && available.length === 1) {
      const i = available[0],
        first = show(i);
      // Do not translate an unknown product by guessing or mix writing systems.
      if (
        i.qty != null &&
        first.length <= 32 &&
        (z
          ? /^[\p{Script=Han}\d]+$/u.test(first)
          : extra(l)
            ? !!translated(l, "names", i.key)
            : /^[a-z0-9 '-]+$/i.test(first))
      ) {
        return (
          summary +
          (z ? "" : " ") +
          tr(l, "restock_hint", {
            first,
            items: z && i.unit ? qty(i, l) + first : print(i),
          })
        );
      }
    }
    return list.length
      ? summary
      : summary + tr(l, "check_not_list", { first: name("milk", l) });
  }
  const st = await stock(db, h);
  if (k === "inventory")
    return st.size
      ? [
          tr(l, "inv_head"),
          ...[...st.values()]
            .slice(0, 25)
            .map(
              (i) =>
                "• " +
                print(i) +
                (i.qty == null ? " " + tr(l, "some") : "") +
                par(days(i.days, l)) +
                (i.expires <= 1.5 ? " ⏳" : ""),
            ),
          ...(st.size > 25 ? ["… +" + (st.size - 25)] : []),
        ].join("\n")
      : tr(l, "inv_empty");
  if (k === "check") {
    const list = await db.shopping(h);
    return items
      .map((i) =>
        st.has(i.key)
          ? tr(l, "check_yes", { items: print(st.get(i.key)!) })
          : tr(l, "check_no", {
              items: show(i),
              tail: list.some((j) => j.key === i.key)
                ? tr(l, "check_on_list")
                : tr(l, "check_not_list", { first: show(i) }),
            }),
      )
      .join("\n");
  }
  if (k === "lasts") {
    if (items.length)
      return items
        .map((i) => {
          const e = st.get(i.key);
          if (extra(l))
            return (
              show(i) +
              ": " +
              (!e
                ? phrase(l, "empty")
                : !isFinite(e.days)
                  ? tr(l, "lasts_none")
                  : days(e.days, l) +
                    par(phrase(l, e.rate ? "usage" : "cycle")))
            );
          return (
            show(i) +
            (z ? "：" : ": ") +
            (!e
              ? z
                ? "已经没了"
                : "out"
              : !isFinite(e.days)
                ? z
                  ? "记录还不够，估不出来"
                  : "not enough history yet"
                : days(e.days, l) +
                  par(
                    e.rate
                      ? z
                        ? "按最近用量"
                        : "at your recent usage"
                      : z
                        ? "按以往补货周期"
                        : "based on past restocks",
                  ))
          );
        })
        .join("\n");
    const known = [...st.values()]
      .filter((i) => isFinite(i.days))
      .sort((a, b) => a.days - b.days);
    return known.length
      ? [
          tr(l, "lasts_head"),
          ...known
            .slice(0, 10)
            .map(
              (i) =>
                "• " +
                show(i) +
                " " +
                days(i.days, l) +
                (i.days <= 2 ? " ⚠️" : ""),
            ),
          ...(known[0].days > 2 ? [tr(l, "lasts_nothing_low")] : []),
        ].join("\n")
      : tr(l, "lasts_none");
  }
  if (
    !items.length ||
    !["need", "unneed", "bought", "used", "out", "have"].includes(k)
  )
    return tr(l, "unknown");
  const reporter = k === "bought" ? await reporterKey(h, handle) : "";
  const current = new Map<string, Item>(st);
  const stmts: import("./database").Statement[] = [],
    removed = new Map<number, string>(),
    out: string[] = [],
    parts: string[] = [];
  const push = (sql: string, ...args: unknown[]) =>
    stmts.push(db.stmt(sql, ...args));
  for (const i of items) {
    const old = current.get(i.key),
      nm = show(i),
      q = qty(i, l),
      blank = { ...i, qty: null, unit: null };
    if (k === "need") {
      stmts.push(db.add(m, i));
      continue;
    }
    if (k === "unneed" || k === "bought" || k === "have") {
      removed.set(stmts.length, nm);
      push("DELETE FROM shopping WHERE household_id=? AND key=?", h, i.key);
    }
    if (k === "unneed") continue;
    const log = (kind: string, x: Item) =>
      push(
        "INSERT INTO inv_log(household_id,key,kind,qty,unit,by,at) VALUES(?,?,?,?,?,?,?)",
        h,
        x.key,
        kind,
        x.qty,
        x.unit,
        handle,
        db.now,
      );
    log(k, i);
    if (k === "bought") stmts.push(purchaseStatement(db, m, reporter, i));
    const same = old?.qty != null && i.qty != null && old.unit === i.unit;
    let total = i.qty;
    if (k === "used") {
      parts.push(nm + (q ? " -" + q : ""));
      if (same) total = old.qty! - i.qty!;
      else if (old) continue;
      else total = null;
    }
    if (k === "out" || (k === "used" && total != null && total <= 0)) {
      if (k === "used") log("out", blank);
      push("DELETE FROM items WHERE household_id=? AND key=?", h, i.key);
      stmts.push(db.add(m, blank));
      current.delete(i.key);
      out.push(nm);
      continue;
    }
    if (k === "bought") {
      if (same) total = old.qty! + i.qty!;
      parts.push(
        nm +
          (q ? " +" + q : " ✓") +
          (same
            ? par(
                (extra(l) ? phrase(l, "total") + ": " : z ? "共 " : "now ") +
                  qty({ ...i, qty: total }, l),
              )
            : ""),
      );
    }
    current.set(i.key, { ...i, qty: total });
    push(
      "INSERT INTO items(household_id,key,name,qty,unit,updated_by,updated_at,bought_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(household_id,key) DO UPDATE SET name=excluded.name,qty=CASE WHEN ?=1 AND items.unit IS NOT DISTINCT FROM excluded.unit AND items.qty IS NOT NULL THEN items.qty+excluded.qty ELSE excluded.qty END,unit=excluded.unit,updated_by=excluded.updated_by,updated_at=excluded.updated_at,bought_at=coalesce(excluded.bought_at,items.bought_at)",
      h,
      i.key,
      i.name,
      k === "bought" ? i.qty : total,
      k === "used" && !same ? null : i.unit,
      handle,
      db.now,
      k === "bought" ? db.now : null,
      +(k === "bought"),
    );
  }
  const result = await db.batch(stmts);
  const crossed = [...removed]
    .filter(([idx]) => result[idx].meta.changes)
    .map(([, nm]) => nm);
  const names = items.map(show).join(sep);
  if (k === "unneed")
    return tr(l, crossed.length ? "unneed" : "unneed_none", {
      items: crossed.join(sep) || names,
    });
  if (k === "need" || k === "out")
    return tr(l, k, {
      items: k === "need" ? items.map(print).join(sep) : names,
      n: (await db.shopping(h)).length,
    });
  if (k === "have") return tr(l, k, { items: items.map(print).join(sep) });
  if (k === "bought")
    return (
      tr(l, k, { items: parts.join(sep) }) +
      (crossed.length
        ? "\n" + tr(l, "bought_crossed", { items: crossed.join(sep) })
        : "")
    );
  const after = await stock(db, h);
  items.forEach((i, n) => {
    const a = after.get(i.key);
    if (a?.qty != null && a.unit === i.unit && i.qty != null)
      parts[n] += par(
        (extra(l)
          ? phrase(l, "left") + ": " + qty(a, l)
          : z
            ? "剩 " + qty(a, l)
            : qty(a, l) + " left") +
          (z ? "，" : ", ") +
          days(a.days, l),
      );
  });
  return (
    tr(l, "used", { items: parts.join(sep) }) +
    (out.length ? tr(l, "used_out_tail", { items: out.join(sep) }) : "")
  );
}
