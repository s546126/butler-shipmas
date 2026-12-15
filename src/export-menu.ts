import {
  checkIn,
  claimTrip,
  releaseTrip,
  storeName,
  noItems,
} from "./shopping-trips";
import { issueStores } from "./favorite-stores";
import { setupArrival, revokeArrival } from "./arrival";
import { name, type Member, type Store } from "./core";
import type { Parsed } from "./parser";
import { issueExport } from "./shopping-export";

export interface Option {
  number: number;
  label: string;
  action: "category" | "stores" | "store" | "cancel" | "claim" | "release";
  store?: string;
  offset?: number;
}
export interface Menu {
  id: string;
  options: Option[];
}
export interface ShoppingReply {
  text: string;
  menu?: Menu;
}
interface Pending extends Member {
  id: string;
  options: string;
  poll_id: string | null;
  option_ids: string | null;
}
const instructions = (zh: boolean) =>
  zh
    ? "请给清单里的商品指定商店，例如「设置商店 牛奶 = 街角超市」。用 - 清除归属。"
    : "Assign an item on the list, e.g. “set store milk = Corner Market”. Use - to clear it.";

async function assignStore(db: Store, m: Member, arg: string) {
  const zh = m.lang === "zh";
  const parts = arg.split(/[=＝]/).map((s) => s.trim());
  const [product, raw] = parts;
  const store = raw === "-" ? "-" : storeName(raw ?? "");
  if (parts.length !== 2 || !product || !store) return instructions(zh);
  const rows = await db.rows<{ key: string; name: string; export_id: string }>(
    "SELECT key,name,export_id FROM shopping WHERE household_id=?",
    m.household_id,
  );
  const matches = rows.filter((i) =>
    [i.name, name(i.key, m.lang, i.name)].some(
      (n) => n.toLowerCase() === product.toLowerCase(),
    ),
  );
  if (
    matches.length !== 1 ||
    !(await db.run(
      "UPDATE shopping SET store=? WHERE household_id=? AND export_id=?",
      store === "-" ? null : store,
      m.household_id,
      matches[0].export_id,
    ))
  )
    return zh
      ? "没有找到唯一的未买项，请核对清单中的商品名。"
      : "Use the exact name of one unbought item.";
  return (
    product + " → " + (store === "-" ? (zh ? "未指定" : "Unassigned") : store)
  );
}

async function openMenu(
  db: Store,
  m: Member,
  stores: boolean,
  offset = 0,
): Promise<ShoppingReply> {
  const zh = m.lang === "zh";
  let options: Option[];
  if (stores) {
    const rows = await db.rows<{ store: string }>(
      `SELECT DISTINCT store FROM shopping WHERE household_id=? AND store IS NOT NULL
       ORDER BY store LIMIT 9 OFFSET ?`,
      m.household_id,
      offset,
    );
    if (!rows.length)
      return {
        text:
          (zh ? "没有已指定的商店。" : "No stores assigned. ") +
          instructions(zh),
      };
    // Disjoint numbers keep a repeated reply to step one from choosing a store.
    const first = 3 + offset + Math.floor(offset / 8);
    options = rows.slice(0, 8).map(({ store }, index) => ({
      number: first + index,
      action: "store",
      label: store,
      store,
    }));
    if (rows.length > 8)
      options.push({
        number: first + 8,
        label: zh ? "更多商店" : "More stores",
        action: "stores",
        offset: offset + 8,
      });
    options.push({
      number: 0,
      label: zh ? "取消" : "Cancel",
      action: "cancel",
    });
  } else {
    options = [
      {
        number: 1,
        label: zh ? "整张清单，按类目分组" : "Full list by category",
        action: "category",
      },
      {
        number: 2,
        label: zh ? "选择一家商店" : "Choose one store",
        action: "stores",
      },
    ];
  }
  const question = stores
    ? zh
      ? "只导出哪家店的商品？"
      : "Which store only?"
    : zh
      ? "怎么导出采购清单？"
      : "How should I export your shopping list?";
  return saveMenu(db, m, question, options);
}

export async function saveMenu(
  db: Store,
  m: Member,
  question: string,
  options: Option[],
): Promise<ShoppingReply> {
  const zh = m.lang === "zh";
  const id = crypto.randomUUID();
  await db.batch([
    db.stmt("DELETE FROM shopping_choices WHERE expires_at<=?", db.now),
    db.stmt(
      `INSERT INTO shopping_choices(id,handle,chat_id,household_id,lang,options,expires_at)
       VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(handle,chat_id) DO UPDATE SET id=excluded.id,household_id=excluded.household_id,
         lang=excluded.lang,options=excluded.options,poll_id=NULL,option_ids=NULL,expires_at=excluded.expires_at`,
      id,
      m.handle,
      m.chat_id,
      m.household_id,
      m.lang,
      JSON.stringify(options),
      db.now + 300,
    ),
  ]);
  return {
    menu: { id, options },
    text: [
      question,
      ...options.map(optionText),
      zh
        ? "5 分钟内回复数字，或点击投票（如有）。仅首次选择有效。"
        : "Reply with a number or tap a poll option if shown. First choice counts, within 5 min.",
    ].join("\n"),
  };
}

export const optionText = (option: Option) =>
  option.number + ". " + option.label;

async function link(db: Store, m: Member, store: string | null) {
  const text = await issueExport(db, m, store);
  if (text) return { text };
}

export async function startShoppingCommand(
  db: Store,
  m: Member,
  p: Parsed,
): Promise<ShoppingReply | undefined> {
  // Explicit commands replace any unfinished flow, including a still-visible old poll.
  await db.run(
    "DELETE FROM shopping_choices WHERE handle=? AND chat_id=?",
    m.handle,
    m.chat_id,
  );
  if (p.intent === "set_store")
    return { text: await assignStore(db, m, p.arg) };
  if (p.intent === "export_category") return link(db, m, null);
  if (p.intent === "manage_stores") return { text: await issueStores(db, m) };
  if (p.intent === "disable_arrival")
    return { text: await revokeArrival(db, m) };
  if (p.intent === "export_store" && !p.arg) return openMenu(db, m, true);
  if (p.intent === "export") return openMenu(db, m, false);
  const store = storeName(p.arg);
  if (!store) return { text: instructions(m.lang === "zh") };
  if (p.intent === "export_store") return link(db, m, store);
  if (p.intent === "release_trip")
    return { text: await releaseTrip(db, m, store) };
  if (p.intent === "enable_arrival")
    return { text: await setupArrival(db, m, store) };
  if (p.intent !== "arrive") return;
  const trip = await checkIn(db, m, store);
  if (!trip) return { text: noItems(m.lang === "zh") };
  return saveMenu(db, m, trip.question, trip.options);
}

export type Choice = { number: number } | { poll: string; option: string };

export async function chooseShoppingOption(
  db: Store,
  handle: string,
  chat: string,
  choice: Choice,
) {
  const current = await db
    .stmt(
      `SELECT c.*,h.code,m.opted_out FROM shopping_choices c
      JOIN members m ON m.handle=c.handle AND m.household_id=c.household_id AND m.chat_id=c.chat_id
      JOIN households h ON h.id=c.household_id
      WHERE c.handle=? AND c.chat_id=? AND c.expires_at>? AND m.opted_out=0`,
      handle,
      chat,
      db.now,
    )
    .first<Pending>();
  if (!current) return;
  const options: Option[] = JSON.parse(current.options);
  let option: Option | undefined;
  if ("number" in choice) {
    option = options.find((o) => o.number === choice.number);
    if (!option)
      return {
        m: current,
        reply: {
          text:
            current.lang === "zh"
              ? "请回复当前菜单里的数字。"
              : "Reply with a number from the current menu.",
        },
      };
  } else {
    if (current.poll_id !== choice.poll || !current.option_ids) return;
    const ids: string[] = JSON.parse(current.option_ids);
    option = options[ids.indexOf(choice.option)];
    if (!option) return;
  }
  // Only one contender (SMS or vote, even with distinct event IDs) can claim this menu.
  if (
    !(await db.run(
      `DELETE FROM shopping_choices WHERE id=? AND expires_at>? AND EXISTS
      (SELECT 1 FROM members WHERE handle=? AND chat_id=? AND household_id=? AND opted_out=0)`,
      current.id,
      db.now,
      handle,
      chat,
      current.household_id,
    ))
  )
    return;
  let reply: ShoppingReply | undefined;
  switch (option.action) {
    case "stores":
      reply = await openMenu(db, current, true, option.offset);
      break;
    case "cancel":
      reply = { text: current.lang === "zh" ? "已取消。" : "Cancelled." };
      break;
    case "claim":
    case "release":
      if (!option.store) return;
      reply = {
        text: await (option.action === "claim" ? claimTrip : releaseTrip)(
          db,
          current,
          option.store,
        ),
      };
      break;
    case "category":
      reply = await link(db, current, null);
      break;
    case "store":
      if (!option.store) return;
      reply = await link(db, current, option.store);
  }
  if (reply) return { m: current, reply };
}
