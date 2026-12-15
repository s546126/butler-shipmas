// Match before shopping queries, platform names and any model inference.
export function shoppingCommand(text: string) {
  const s = text.trim().replace(/\s+/g, " ");
  const assign = s.match(/^(设置商店|set store) (.+)$/i);
  if (assign)
    return {
      intent: "set_store",
      lang: assign[1] === "设置商店" ? "zh" : "en",
      arg: assign[2],
    } as const;
  const query = s.replace(/[。.!！?？]+$/, "");
  const trip = tripCommand(query);
  if (trip) return trip;
  const zh = query.replace(
    /^请?导出\s*(?:采购|购物|买菜)清单\s*/,
    "导出采购清单",
  );
  if (zh === "导出采购清单")
    return { intent: "export", lang: "zh", arg: "" } as const;
  if (
    /^(?:请?按(?:类目|分类)导出(?:(?:采购|购物|买菜)清单)?|导出采购清单按(?:类目|分类))$/.test(
      zh,
    )
  )
    return { intent: "export_category", lang: "zh", arg: "" } as const;
  const store = zh.match(
    /^(?:请?按商店导出(?:(?:采购|购物|买菜)清单)?|导出采购清单按商店)(?:[：: ]+(.+))?$/,
  );
  if (store)
    return { intent: "export_store", lang: "zh", arg: store[1] ?? "" } as const;
  const en = query.match(
    /^(?:please )?export (?:my |our |the )?(?:shopping|grocery) list(?: (by category|by store|for)(?:[: ]+(.+))?)?$/i,
  );
  if (en)
    return {
      intent: !en[1]
        ? "export"
        : en[1].toLowerCase() === "by category"
          ? "export_category"
          : "export_store",
      lang: "en",
      arg: en[2] ?? "",
    } as const;
}

const tripCommands = [
  ["manage_stores", "zh", /^(?:管理)?常用门店$/],
  ["manage_stores", "en", /^(?:manage )?favou?rite stores$/i],
  [
    "arrive",
    "zh",
    /^(?:我(?:已经|刚刚|刚)?(?:到达|到)了?|到店[：: ]+)\s*(.+?)\s*了?$/,
  ],
  [
    "arrive",
    "en",
    /^(?:i(?:['’]m| am) (?:now )?at|(?:i(?:['’]ve| have)? )?(?:just )?arrived at|i(?: just)? got to) (.+)$/i,
  ],
  ["release_trip", "zh", /^取消认领\s*(.+)$/],
  [
    "release_trip",
    "en",
    /^(?:cancel|release) (?:my )?(?:trip|claim)(?: at| for)? (.+)$/i,
  ],
  ["enable_arrival", "zh", /^(?:开启|启用)到店提醒[：: ]*(.+)$/],
  ["enable_arrival", "en", /^enable arrival alerts? (?:for )?(.+)$/i],
  ["disable_arrival", "zh", /^(?:关闭|撤销|停用)到店提醒$/],
  ["disable_arrival", "en", /^(?:disable|revoke) arrival alerts?$/i],
] as const;
function tripCommand(query: string) {
  for (const [intent, lang, re] of tripCommands) {
    const match = query.match(re);
    if (match) return { intent, lang, arg: match[1]?.trim() ?? "" };
  }
}
