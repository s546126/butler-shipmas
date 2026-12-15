import { digest, newToken, privateOrigin } from "./private-links";
import { qty, type Item, type Member, type Store, type Lang } from "./core";

const categories = [
  [
    "果蔬",
    "Produce",
    "tomato potato onion garlic scallion carrot greens cabbage cucumber pepper mushroom lettuce corn banana apple orange lemon avocado",
  ],
  ["蛋奶", "Dairy & eggs", "egg milk cheese butter yogurt"],
  [
    "肉类和水产",
    "Meat & seafood",
    "beef pork chicken bacon sausage ham salmon fish shrimp",
  ],
  [
    "主食和调味品",
    "Pantry",
    "tofu bread rice noodles pasta flour cereal sugar salt oil soy_sauce vinegar",
  ],
  ["饮品", "Drinks", "coffee tea juice water beer"],
  [
    "日用品",
    "Household",
    "toilet_paper tissues paper_towels detergent dish_soap shampoo toothpaste trash_bags hand_soap",
  ],
] as const;

function category(key: string, lang: Lang) {
  const group = categories.find(([, , keys]) => keys.split(" ").includes(key));
  return lang === "zh"
    ? (group?.[0] ?? "未分类")
    : (group?.[1] ?? "Uncategorized");
}

export function shoppingTitle(row: Item, lang: Lang) {
  const amount = row.qty == null ? row.unit : qty(row, lang);
  return [row.name, amount]
    .filter(Boolean)
    .join(" ")
    .replace(/[\r\n]+/g, " ");
}

export async function issueExport(db: Store, m: Member, store: string | null) {
  const origin = privateOrigin(db);
  const token = newToken();
  const [, issued] = await db.batch([
    db.stmt("DELETE FROM shopping_exports WHERE expires_at<=?", db.now),
    db.stmt(
      `INSERT INTO shopping_exports(digest,handle,household_id,lang,store,expires_at)
       SELECT ?,handle,household_id,?,?,? FROM members
       WHERE handle=? AND household_id=? AND chat_id=? AND opted_out=0`,
      await digest(token),
      m.lang,
      store,
      db.now + 600,
      m.handle,
      m.household_id,
      m.chat_id,
    ),
  ]);
  if (!issued.meta.changes) return;
  const link = origin + "/export#" + token;
  return (
    (m.lang === "zh"
      ? "查看采购清单（10 分钟内有效，请勿转发）"
      : "View shopping list (private, expires in 10 min)") +
    "\n" +
    link
  );
}

interface ExportRow extends Item {
  target: string | null;
  lang: Lang;
  store: string | null;
  export_id: string | null;
}

export async function readExport(db: Store, token: string, trialOnly = false) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  // One snapshot checks current membership and pins both scope and filter.
  // The left join distinguishes an empty list from an invalid link.
  const rows = await db.rows<ExportRow>(
    `SELECT e.lang, e.store AS target, s.export_id, s.key, s.name, s.qty, s.unit, s.store
     FROM shopping_exports e
     JOIN members m ON m.handle=e.handle AND m.household_id=e.household_id AND m.opted_out=0
     LEFT JOIN shopping s ON s.household_id=e.household_id AND (e.store IS NULL OR s.store=e.store)
     WHERE e.digest=? AND e.expires_at>? ${trialOnly ? "AND e.handle LIKE 'shipmas:%'" : ""} ORDER BY s.added_at,s.rowid`,
    await digest(token),
    db.now,
  );
  if (!rows.length) return;
  const { target, lang } = rows[0];
  const entries = rows.flatMap((row) => {
    if (!row.export_id) return [];
    const section = category(row.key, lang);
    const title = shoppingTitle(row, lang);
    return [
      {
        id: row.export_id,
        name: row.name,
        quantity: row.qty,
        unit: row.unit,
        category: section,
        store: row.store,
        title,
        marker: "butler-shopping-" + row.export_id,
      },
    ];
  });
  const groups = new Map<string, typeof entries>();
  for (const item of entries) {
    const heading = target ?? item.category;
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading)!.push(item);
  }
  return {
    version: 1,
    mode: target === null ? "category" : "store",
    store: target,
    items: Array.from(groups.values()).flat(),
    text: Array.from(
      groups,
      ([heading, group]) =>
        (target === null ? heading + "\n" : "") +
        group.map((i) => i.title).join("\n"),
    ).join("\n\n"),
  };
}
