import { extra, translated, phrase } from "./locale";
import { type Store, type Member, type Item, tr, name, label } from "./core";
import data from "./catalog.json";
import { stock, days, type Stock } from "./pantry";
import { local } from "./schedule";
import { cart } from "./links";
const recipes = data.recipes as unknown as Record<
  string,
  [string, string, Record<string, number | null>]
>;
const ingredients = (id: string) => Object.entries(recipes[id][2]);
function rank(st: Stock, recent?: string[]) {
  return Object.keys(recipes)
    .map((id) => {
      const ing = ingredients(id);
      const miss = ing
        .filter(([k, n]) => {
          const i = st.get(k);
          return !i || (n != null && i.qty != null && !i.unit && i.qty < n);
        })
        .map(([k]) => k);
      const have = ing.length - miss.length;
      const score =
        have * 4 -
        miss.length * 5 +
        6 * ing.filter(([k]) => (st.get(k)?.expires ?? Infinity) <= 3).length -
        8 * (recent ?? []).filter((x) => x === id).length;
      return { id, miss, score, have };
    })
    .filter((r) => r.have && r.miss.length <= 2)
    .sort(
      (a, b) => b.score - a.score || (recent ? a.id.localeCompare(b.id) : 0),
    );
}
function week(st: Stock) {
  const virtual = new Map(st),
    ids: string[] = [];
  while (ids.length < 7) {
    const best = rank(virtual).find((r) => !ids.includes(r.id));
    if (!best) break;
    ids.push(best.id);
    for (const [key, n] of ingredients(best.id)) {
      const i = virtual.get(key);
      if (!i) continue;
      const qty = n != null && i.qty != null && !i.unit ? i.qty - n : i.qty;
      if (qty !== null && qty <= 0) virtual.delete(key);
      else virtual.set(key, { ...i, qty, expires: Infinity });
    }
  }
  return ids;
}
function missing(st: Stock, plan: string[]) {
  const need = new Map<string, number | null>();
  for (const id of plan)
    for (const [key, n] of ingredients(id)) {
      if (n != null) need.set(key, (need.get(key) ?? 0) + n);
      else if (!need.has(key)) need.set(key, null);
    }
  const rows: Item[] = [];
  for (const [key, n] of need) {
    const i = st.get(key);
    if (i && (n == null || i.unit || i.qty == null || i.qty >= n)) continue;
    rows.push({
      key,
      name: key,
      qty: n === null ? null : n - (i?.qty ?? 0),
      unit: null,
    });
  }
  return rows;
}
interface Menu {
  recipe: string;
  shown: string;
  day: string;
}
export async function menu(db: Store, m: Member, intent: string) {
  const { household_id: h, lang: l } = m,
    z = l === "zh",
    sep = z ? "、" : ", ",
    brief = intent === "brief";
  const st = await stock(db, h),
    date = local(db.now),
    today = date.toISODate();
  const dish = (id: string) =>
      translated(l, "recipes", id) ?? recipes[id][z ? 0 : 1],
    nm = (key: string) => name(key, l);
  if (!st.size && intent !== "plan_shop")
    return brief ? "" : tr(l, "menu_empty");
  if (intent === "menu_week" || intent === "plan_shop") {
    const saved =
      intent === "plan_shop" &&
      (await db
        .stmt("SELECT recipes FROM week_plans WHERE household_id=?", h)
        .first<string>("recipes"));
    const plan: string[] = saved ? JSON.parse(saved) : week(st);
    if (!plan.length) return tr(l, st.size ? "menu_none" : "menu_empty");
    if (intent === "menu_week") {
      await db.run(
        "INSERT INTO week_plans VALUES(?,?,?,?) ON CONFLICT(household_id) DO UPDATE SET start_day=excluded.start_day,recipes=excluded.recipes,created_at=excluded.created_at",
        h,
        today,
        JSON.stringify(plan),
        db.now,
      );
      return [
        tr(l, "week_head"),
        ...plan.map((id, i) => {
          const d = date.plus({ days: i });
          return (
            (z
              ? "周" + "一二三四五六日"[d.weekday - 1]
              : d.setLocale(l).toFormat("ccc")) +
            " " +
            dish(id)
          );
        }),
        tr(l, "week_foot"),
      ].join("\n");
    }
    const rows = missing(st, plan);
    if (!rows.length) return tr(l, "plan_none");
    await db.batch(rows.map((i) => db.add(m, i)));
    return [
      tr(l, "plan_ok", { items: rows.map((i) => label(i, l)).join(sep) }),
      await cart(db.env, rows, l),
      tr(l, "order_foot"),
    ].join("\n");
  }
  const recent = await db.rows<Menu>(
    "SELECT * FROM menus WHERE household_id=? ORDER BY day DESC LIMIT 3",
    h,
  );
  const cur = recent.find((r) => r.day === today),
    options = rank(
      st,
      recent.map((r) => r.recipe),
    );
  let shown: string[] = JSON.parse(cur?.shown ?? "[]");
  let pick =
    intent !== "swap" ? options.find((r) => r.id === cur?.recipe) : undefined;
  if (!pick) {
    pick = options.find((r) => !shown.includes(r.id));
    if (!pick) {
      shown = [];
      pick = options.find((r) => r.id !== cur?.recipe);
    }
    if (pick)
      await db.run(
        "INSERT INTO menus VALUES(?,?,?,?) ON CONFLICT(household_id,day) DO UPDATE SET recipe=excluded.recipe,shown=excluded.shown",
        h,
        today,
        pick.id,
        JSON.stringify([...shown, pick.id]),
      );
  }
  const lines: string[] = [],
    keys = new Set(pick?.miss);
  if (pick) {
    const ing = Object.keys(recipes[pick.id][2]),
      soon = ing.filter((k) => (st.get(k)?.expires ?? Infinity) <= 2);
    lines.push(
      tr(l, "menu_today", {
        dish: dish(pick.id),
        ings: ing.map(nm).join(" + "),
      }),
    );
    if (soon.length)
      lines.push(tr(l, "menu_expiring", { items: soon.map(nm).join(sep) }));
    if (keys.size)
      lines.push(tr(l, "menu_missing", { items: [...keys].map(nm).join(sep) }));
    lines.push(tr(l, "menu_foot"));
  } else if (!brief) return tr(l, "menu_none");
  if (brief) {
    const low = [...st.values()]
      .filter((i) => i.days <= 2)
      .sort((a, b) => a.days - b.days);
    const soon = [...st.values()].filter((i) => i.expires <= 1.5 && i.days > 2);
    for (const i of low) keys.add(i.key);
    if (low.length)
      lines.push(
        (extra(l)
          ? "⚠️ " + phrase(l, "low") + ": "
          : z
            ? "⚠️ 快用完："
            : "⚠️ Running low: ") +
          low
            .map((i) => name(i.key, l, i.name) + " (" + days(i.days, l) + ")")
            .join(sep) +
          (extra(l)
            ? " → 🛒"
            : z
              ? "，已加入采购清单。"
              : " — added to your shopping list."),
      );
    if (soon.length)
      lines.push(
        (extra(l)
          ? "⏳ " + phrase(l, "soon") + ": "
          : z
            ? "⏳ 快过期，先吃："
            : "⏳ Use soon: ") +
          soon.map((i) => name(i.key, l, i.name)).join(sep),
      );
    if (!lines.length) return "";
    lines.unshift(
      extra(l)
        ? "☀️ " + phrase(l, "brief")
        : z
          ? "☀️ 家庭早报"
          : "☀️ Butler morning briefing",
    );
  }
  if (keys.size) {
    await db.batch(
      [...keys].map((key) =>
        db.add(m, {
          key,
          name: st.get(key)?.name ?? nm(key),
          qty: null,
          unit: null,
        }),
      ),
    );
    const all = await db.shopping(h);
    lines.push(
      await cart(
        db.env,
        all.filter((i) => keys.has(i.key)),
        l,
      ),
    );
    if (brief && all.length > keys.size)
      lines.push(
        extra(l)
          ? phrase(l, "cart") + ": " + all.length + " · " + tr(l, "list_tail")
          : z
            ? "采购清单共 " + all.length + " 项，回「下单」看全部"
            : all.length + ' items on the list. Text "order" for all.',
      );
  }
  if (brief)
    lines.push(
      extra(l)
        ? phrase(l, "off")
        : z
          ? "回「早报关」停止推送"
          : 'Text "briefing off" to stop these.',
    );
  return lines.join("\n");
}
