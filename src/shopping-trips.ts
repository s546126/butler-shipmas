import type { Item, Member, Store } from "./core";
import type { Option } from "./export-menu";
import { shoppingTitle } from "./shopping-export";

// Keep aliases explicit, exact and shared with assignment and export. All
// other stores use their assigned spelling and the existing NOCASE collation.
export function storeName(input: string) {
  const store = input.trim().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} &'_.()-]{0,39}$/u.test(store)) return;
  return /^(?:traderjoe'?s|tj'?s|缺德舅)$/i.test(store.replaceAll(" ", ""))
    ? "Trader Joe's"
    : store;
}

export function noItems(zh: boolean) {
  return zh
    ? "这家店没有指定的待买项。请核对店名，或发「设置商店 牛奶 = 街角超市」。"
    : "No unbought items assigned here. Check the store name or text “set store milk = Corner Market”.";
}

export async function checkIn(db: Store, m: Member, store: string) {
  const zh = m.lang === "zh";
  const rows = await db.rows<
    Item & { store: string; claimed: number; mine: number }
  >(
    `SELECT s.key,s.name,s.qty,s.unit,s.store,t.handle IS NOT NULL AS claimed,t.handle=m.handle AS mine
     FROM shopping s JOIN members m ON s.household_id=m.household_id
     LEFT JOIN shopping_trips t ON t.household_id=s.household_id AND t.store=s.store AND t.expires_at>?
     WHERE m.handle=? AND m.chat_id=? AND m.opted_out=0 AND s.household_id=? AND s.store=?
     ORDER BY s.added_at,s.rowid`,
    db.now,
    m.handle,
    m.chat_id,
    m.household_id,
    store,
  );
  if (!rows.length) return;
  const { claimed, mine } = rows[0];
  const lines = [
    rows[0].store,
    ...rows.map((i) => "• " + shoppingTitle(i, m.lang)),
  ];
  const options: Option[] = [];
  if (claimed) {
    lines.push(
      mine
        ? zh
          ? "你已认领本次采购。"
          : "You claimed this trip."
        : zh
          ? "家人已认领本次采购。"
          : "Another household member claimed this trip.",
    );
    if (mine)
      options.push({
        number: 0,
        action: "release",
        store,
        label: zh ? "取消我的认领" : "Release my claim",
      });
  } else {
    options.push({
      number: 1,
      action: "claim",
      store,
      label: zh
        ? "认领采购（家人可见，2 小时）"
        : "Claim trip (shared for 2 hours)",
    });
  }
  options.push({
    number: 2,
    action: "store",
    store,
    label: zh ? "导出到 Apple 提醒事项" : "Export to Apple Reminders",
  });
  return { question: lines.join("\n"), options };
}

export async function claimTrip(db: Store, m: Member, store: string) {
  const zh = m.lang === "zh";
  // All contenders, including holders of stale menus, use the same conditional
  // insert. Repeating a claim cannot extend the original owner's lease.
  const changed = await db.run(
    `INSERT INTO shopping_trips(household_id,store,handle,expires_at)
     SELECT household_id,?,handle,? FROM members m
     WHERE handle=? AND household_id=? AND chat_id=? AND opted_out=0
       AND EXISTS (SELECT 1 FROM shopping s WHERE s.household_id=m.household_id AND s.store=?)
     ON CONFLICT(household_id,store) DO UPDATE SET handle=excluded.handle,expires_at=excluded.expires_at
     WHERE shopping_trips.expires_at<=?`,
    store,
    db.now + 7200,
    m.handle,
    m.household_id,
    m.chat_id,
    store,
    db.now,
  );
  if (!changed)
    return zh
      ? "未能认领。这家店已有人认领或清单已变，请重新查看。"
      : "Not claimed. This trip was taken or the list changed. Check in again.";
  return zh
    ? `你已认领 ${store} 的采购，2 小时后自动失效。取消请发「取消认领 ${store}」。导出请发「按商店导出 ${store}」。买完请另发「买了…」。`
    : `You claimed ${store} for 2 hours. Text “cancel trip at ${store}” to release or “export shopping list for ${store}” to export. Report purchases separately with “bought …”.`;
}

export async function releaseTrip(db: Store, m: Member, store: string) {
  const changed = await db.run(
    "DELETE FROM shopping_trips WHERE household_id=? AND store=? AND handle=? AND expires_at>?",
    m.household_id,
    store,
    m.handle,
    db.now,
  );
  return m.lang === "zh"
    ? changed
      ? "已取消认领，清单未变。"
      : "你没有认领这家店的采购。"
    : changed
      ? "Claim released. List unchanged."
      : "You have no active claim here.";
}
