import { extra, translated, phrase } from "./locale";
import {
  type Env,
  type Item,
  type Lang,
  field,
  label,
  name,
  tr,
  rx,
} from "./core";
import data from "./catalog.json";
import type { Parsed } from "./parser";
const platforms = data.platforms as unknown as Record<
  string,
  [string, string, string | null, string]
>;
const url = (k: string, q = "") =>
  platforms[k][2]?.replace("{q}", encodeURIComponent(q)) ?? platforms[k][3];
const asian = url("hungrypanda") + " · " + url("fantuan");
const app = "https://apps.apple.com/app/id1119397292";
export async function cart(env: Env, rows: Item[], l: Lang) {
  const z = l === "zh",
    names = rows.map((i) => label(i, l)),
    en = (i: Item) => name(i.key, "en", i.name);
  if (env.INSTACART_API_KEY)
    try {
      const line_items = rows.map((i, n) => ({
        name: en(i),
        display_text: names[n],
        line_item_measurements: [
          {
            quantity: (i.qty || 1) * (i.unit === "jin" ? 500 : 1),
            unit:
              i.unit === "jin"
                ? "gram"
                : (field<string>(data.ic, i.unit ?? "") ?? "each"),
          },
        ],
      }));
      const base =
        env.INSTACART_ENV === "production"
          ? "https://connect.instacart.com"
          : "https://connect.dev.instacart.tools";
      const res = await fetch(base + "/idp/v1/products/products_link", {
        method: "POST",
        headers: {
          authorization: "Bearer " + env.INSTACART_API_KEY,
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          title: extra(l)
            ? phrase(l, "cart")
            : z
              ? "家庭采购清单"
              : "Butler shopping list",
          link_type: "shopping_list",
          expires_in: 30,
          line_items,
          landing_page_configuration: { enable_pantry_items: true },
        }),
      });
      if (res.ok) {
        const link = (await res.json<{ products_link_url: string }>())
          .products_link_url;
        if (link?.startsWith("https://"))
          return [
            extra(l)
              ? "🛒 Instacart · " + phrase(l, "cart")
              : z
                ? "🛒 Instacart 购物车已备好，点开自行结账："
                : "🛒 Your Instacart cart is ready. Choose a store and check out:",
            link,
            names.join(z ? "、" : ", "),
          ].join("\n");
      }
    } catch {}
  const lines = [
    extra(l)
      ? "🛒 Instacart · " + phrase(l, "search") + ":"
      : z
        ? "🛒 在 Instacart 搜这些，点开自行加购结账："
        : "🛒 Find these on Instacart and check out yourself:",
    ...rows
      .slice(0, 6)
      .map(
        (i, n) =>
          "• " +
          names[n] +
          ": https://www.instacart.com/store/s?k=" +
          encodeURIComponent(en(i)),
      ),
  ];
  if (rows.length > 6)
    lines.push(
      (extra(l) ? phrase(l, "more") + ": " : z ? "还有：" : "Also: ") +
        names.slice(6).join(z ? "、" : ", "),
    );
  return lines.join("\n");
}
export async function order(env: Env, rows: Item[], l: Lang, k: string) {
  if (!rows.length) return tr(l, "order_empty");
  const z = l === "zh",
    en = (i: Item) => name(i.key, "en", i.name),
    lines: string[] = [];
  if (k) {
    lines.push(platforms[k][z ? 0 : 1]);
    if (platforms[k][2])
      lines.push(
        ...rows.slice(0, 6).map((i) => label(i, l) + ": " + url(k, en(i))),
      );
    else
      lines.push(
        url(k) + (k === "hungrypanda" ? " · " + app : ""),
        (extra(l)
          ? phrase(l, "search") + ": "
          : z
            ? "在应用里搜："
            : "Search in the app: ") +
          rows.map((i) => label(i, l)).join(z ? "、" : ", "),
      );
  } else {
    lines.push(
      await cart(env, rows, l),
      extra(l)
        ? phrase(l, "other") + ":"
        : z
          ? "也可以从以下平台搜索第一项："
          : "Or start with the first item on:",
      "DoorDash: " + url("doordash", en(rows[0])),
      "Uber Eats: " + url("ubereats", en(rows[0])),
    );
    if (rows.some((i) => data.asian.includes(i.key) || rx.CJK.test(i.key)))
      lines.push(
        (z ? "熊猫外卖和饭团外卖的超市：" : "HungryPanda and Fantuan marts: ") +
          asian,
      );
  }
  return [...lines, tr(l, "order_foot_any")].join("\n");
}
export function takeout({ text, lang: l, arg: k }: Parsed, seed: number) {
  const z = l === "zh",
    idx = z ? 0 : 1;
  type Dish = [string, string, string, boolean];
  const dishes = data.takeout as Dish[];
  const wanted = dishes.filter((d) =>
    d
      .slice(0, 3)
      .some((w) => text.toLowerCase().includes(String(w).toLowerCase())),
  );
  const food = text
    .replace(/[，,。.!！?？]+$/, "")
    .match(z ? rx.CRAVING_ZH : rx.CRAVING_EN)?.[1]
    .trim();
  if (
    !wanted.length &&
    food &&
    !/^(外卖|饭|东西|什么|啥|takeout|food|dinner|something)$/i.test(food)
  )
    wanted.push([food, food, food, rx.CJK.test(food)]);
  const pool = dishes.filter(
    (d) => !wanted.includes(d) && (!k || platforms[k][2] || d[3]),
  );
  const offset = seed % pool.length;
  const picks = [
    ...wanted,
    ...pool.slice(offset),
    ...pool.slice(0, offset),
  ].slice(0, 3);
  const lines = [
    k
      ? tr(l, "takeout_head_on", { platform: platforms[k][idx] })
      : tr(l, "takeout_head"),
  ];
  const marts =
    (extra(l)
      ? "HungryPanda · Fantuan: "
      : z
        ? "中餐可以看熊猫外卖和饭团外卖："
        : "Chinese food on HungryPanda and Fantuan: ") + asian;
  const chinese = picks.some((d) => d[3]);
  if (!k && chinese) lines.push(marts);
  picks.forEach((d, i) => {
    lines.push(
      i +
        1 +
        ". " +
        (translated(l, "dishes", d[2]) ?? d[idx]) +
        (k && platforms[k][2] ? ": " + url(k, d[2]) : ""),
    );
    if (!k)
      lines.push(
        "DoorDash: " + url("doordash", d[2]),
        "Uber Eats: " + url("ubereats", d[2]),
      );
  });
  if (!k && !chinese) lines.push(marts);
  if (k && !platforms[k][2])
    lines.push(
      (extra(l)
        ? phrase(l, "search") + ": "
        : z
          ? "打开后搜菜名："
          : "Open and search for these dishes: ") +
        url(k) +
        (k === "hungrypanda" ? " · " + app : ""),
    );
  return [...lines, tr(l, "takeout_foot").split("·")[0].trim()].join("\n");
}
