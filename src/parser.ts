import {
  safe,
  infer,
  AG_MODELS,
  NEBIUS_MODEL,
  completion,
  modelIntents,
  directQuery,
  classifyFailure,
  itemChanges,
  type Prediction,
} from "./understand";
import { shoppingCommand } from "./export-commands";
import languages from "./languages.json";
import vocab from "./translations.json";
import { detect, extra } from "./locale";
import { international } from "./international";
import { rx, num, field, type Env, type Item, type Lang } from "./core";
import data from "./catalog.json";
import rules from "./rules.json";
export interface Parsed {
  intent: string;
  arg: string;
  lang: Lang;
  text: string;
  items: Item[];
  schedule?: { title: string; time: string };
}
function normalize(
  name: string,
  qty: number | null = null,
  unit: string | null = null,
): Item {
  const low = name.toLowerCase(),
    alias = (s: string) => field<string>(data.aliases, s);
  let key = alias(low);
  if (!key && rx.CJK.test(low))
    key =
      alias(
        data.zhAliases.find((a) => a.length > 1 && low.includes(a)) ?? "",
      ) ?? name;
  if (!key) {
    const singular = low
      .replace(/ies$/, "y")
      .replace(/(o|ch|sh)es$/, "$1")
      .replace(/([^s])s$/, "$1");
    key =
      alias(singular) ??
      alias(low.split(" ").at(-1)!) ??
      alias(singular.split(" ").at(-1)!) ??
      singular.replace(/[^\p{L}\d]+/gu, "_").replace(/^_|_$/g, "");
  }
  const pair = field<[string | null, number]>(
    data.units,
    unit?.toLowerCase() ?? "",
  );
  if (pair) {
    unit = pair[0];
    if (qty != null) qty *= pair[1];
  }
  return { key, name, qty, unit };
}
function items(s: string, zh: boolean) {
  function clean(v: string) {
    v = v.replace(/^[\s.。!！~～]+|[\s.。!！~～]+$/g, "");
    for (let i = 0; i < 3; i++)
      v = v.replace(zh ? rx.ZH_FILLER : rx.EN_FILLER, "").trim();
    return v;
  }
  return s
    .split(zh ? rx.SPLIT_ZH : rx.SPLIT_EN)
    .map(clean)
    .filter(Boolean)
    .map((v) => {
      const m = zh
        ? v.match(rx.ZH_LEAD)
        : (v.match(rx.EN_LEAD_ATTACHED) ?? v.match(rx.EN_LEAD));
      if (m && (!zh || m[2] || /^\d/.test(m[1])))
        return normalize(clean(m[3]), num(m[1]), m[2]);
      const tail = zh && v.match(rx.ZH_TRAIL);
      if (tail && (tail[3] || /^\d/.test(tail[2])))
        return normalize(clean(tail[1]), num(tail[2]), tail[3]);
      return normalize(v);
    })
    .filter((i) => i.key && (i.qty === null || Number.isFinite(i.qty)));
}
const compile = (rows: string[][]) =>
  rows.map(([k, s]) => [k, new RegExp(s, "i")] as const);
const actions = compile(rules.actions),
  queries = compile(rules.queries),
  checks = rules.checks.map((s) => new RegExp(s, "i"));
export function parse(text: string): Parsed {
  const command = shoppingCommand(text);
  if (command) return { text, ...command, items: [] };
  const intent = directQuery(text);
  if (intent) return { text, lang: detect(text), intent, arg: "", items: [] };
  return safe(rulesOnly(text));
}
function rulesOnly(text: string): Parsed {
  const lang = detect(text);
  if (extra(lang)) return international(text, lang);
  const zh = lang === "zh",
    raw = text
      .trim()
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, " ")
      .replace(rx.TRAILING, ""),
    s = raw.replace(/[?？ ]+$/, "");
  const result = (intent: string, arg = "", list: Item[] = []): Parsed => ({
    intent,
    arg,
    items: list,
    lang: zh ? "zh" : "en",
    text,
  });
  if (
    /^(?:give me |suggest |show me )?(?:a different|another) (?:dinner|meal|lunch|recipe)(?: idea)?$/i.test(
      s,
    )
  )
    return result("swap");
  const brought = s.match(
    /^(?:我|刚刚|刚|今天)*(?:从(?:超市|菜场|商店))?(?:拎|带|拿|买)回来(?:了)?(.+)$/,
  );
  if (brought) {
    const list = items(brought[1], true);
    if (list.length && list.every((i) => i.qty != null))
      return result("bought", "", list);
  }
  let m = s.match(rx.JOIN_RE);
  if (m) return result("join", m[1].toUpperCase());
  for (const [intent, re] of Object.entries({
    briefing_off: rx.BRIEFING_OFF_RE,
    briefing_on: rx.BRIEFING_ON_RE,
    help: rx.HELP_RE,
    invite: rx.INVITE_RE,
    members: rx.MEMBERS_RE,
    clear_list: rx.CLEAR_RE,
    remind_list: rx.REMIND_LIST_RE,
  }))
    if (re.test(s) || re.test(raw)) return result(intent);
  m =
    s.match(rx.REMIND_CANCEL_ZH) ??
    s.match(rx.REMIND_CANCEL_ZH2) ??
    s.match(rx.REMIND_CANCEL_EN);
  if (m)
    return result("remind_cancel", m.slice(1).filter(Boolean).join(" ").trim());
  m = s.match(rx.REMIND_DONE_RE);
  if (m) return result("remind_done", m[2].trim());
  for (const [platform, pattern] of data.platformAliases) {
    const re = new RegExp(pattern, "ig");
    if (re.test(s)) {
      const rest = s.replace(/(?:熊猫|饭团)外卖/g, " ").replace(re, " ");
      return result(
        rx.GROCERY_WORDS.test(rest) && !rx.TAKEOUT_WORDS.test(rest)
          ? "order"
          : "takeout",
        platform,
      );
    }
  }
  if (
    rx.TAKEOUT_RE.test(s) &&
    !/take out the (trash|garbage|recycling)/i.test(s)
  )
    return result("takeout");
  for (const [intent, re] of Object.entries({
    order: rx.ORDER_RE,
    plan_shop: rx.PLAN_SHOP_RE,
    menu_week: rx.MENU_WEEK_RE,
    swap: rx.SWAP_RE,
    recipe: rx.MENU_TODAY_RE,
  }))
    if (re.test(s)) return result(intent);
  m = s.match(zh ? rx.LASTS_ZH : rx.LASTS_EN);
  if (m)
    return result(
      "lasts",
      "",
      items(
        (m[1] || (zh ? m[2] : "") || "").replace(/^(家里的?|冰箱里的?)/, ""),
        zh,
      ),
    );
  if (
    (zh ? rx.ZH_TRIGGER : rx.EN_TRIGGER).test(s) ||
    rx.ZH_INTERVAL_TAIL.test(s)
  )
    return result("remind_add");
  for (const [intent, re] of queries) if (re.test(s)) return result(intent);
  if (/[?？吗么]$|(?:几|多少)(?:个|了)?$/.test(raw))
    for (const re of checks) {
      m = s.match(re);
      if (m) return result("check", "", items(m[1], zh));
    }
  for (const [intent, re] of actions) {
    m = s.match(re);
    if (m) {
      const list = items(m[1], zh);
      if (list.length) return result(intent, "", list);
    }
  }
  const bare = s.length <= 40 ? items(s, zh) : [];
  return bare.length && bare.every((x) => x.qty !== null)
    ? result("bought", "", bare)
    : result("unknown");
}
async function legacy(text: string, env: Env) {
  const p = parse(text);
  if (p.intent !== "unknown" || !env.LLM_BASE_URL || !env.LLM_MODEL) return p;
  try {
    const headers = new Headers({ "content-type": "application/json" });
    if (env.LLM_API_KEY)
      headers.set("authorization", "Bearer " + env.LLM_API_KEY);
    const res = await fetch(
      env.LLM_BASE_URL.replace(/\/+$/, "") + "/chat/completions",
      {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model: env.LLM_MODEL,
          temperature: 0,
          max_tokens: 300,
          messages: [
            { role: "system", content: rules.prompt },
            { role: "user", content: text },
          ],
        }),
      },
    );
    if (!res.ok) return p;
    const content = (
      await res.json<{ choices: { message: { content: string } }[] }>()
    ).choices[0].message.content;
    const obj = JSON.parse(content.match(/\{.*\}/s)![0]);
    if (rules.intents.includes(obj.intent))
      return {
        ...p,
        intent: String(obj.intent),
        arg: String(obj.code ?? "").toUpperCase(),
        items: (obj.items ?? [])
          .filter((i: Item) => i.name)
          .map((i: Item) =>
            normalize(i.name, Number.isFinite(i.qty) ? i.qty : null, i.unit),
          ),
      } as Parsed;
  } catch {}
  return p;
}

// Only explicit commands can move households, remove reminders or change delivery settings.
const commands = new Set([
  "export",
  "export_store",
  "export_category",
  "set_store",
  "arrive",
  "release_trip",
  "enable_arrival",
  "disable_arrival",
  "manage_stores",
  "join",
  "invite",
  "members",
  "clear_list",
  "briefing_off",
  "briefing_on",
  "help",
  "remind_list",
  "remind_cancel",
  "remind_done",
  "swap",
  "menu_week",
  "plan_shop",
]);
export function fast(p: Parsed) {
  if (directQuery(p.text) === "shopping") return false;
  if (
    directQuery(p.text) ||
    commands.has(p.intent) ||
    (p.arg && ["takeout", "order"].includes(p.intent))
  )
    return true;
  if (["order", "lasts"].includes(p.intent)) return true;
  if (
    /^(?:inventory|pantry|fridge|groceries|list|库存|今天吃什么|点外卖|what's for dinner|order takeout)[?？!！。]*$/i.test(
      p.text.trim(),
    )
  )
    return true;
  if (p.intent === "remind_add")
    return /^(?:每周|每天|每月|remind me to )/i.test(p.text);
  return false;
}
function fromPrediction(p: Parsed, result: Prediction): Parsed {
  const text = p.text,
    intent = modelIntents[result.intent];
  const lang =
    p.lang === "en" &&
    Object.hasOwn(languages, result.language) &&
    !/^(?:what|when|how|which|i |we |need |buy |bought |used |add |out of )/i.test(
      text,
    )
      ? (result.language as Lang)
      : p.lang;
  const base: Parsed = { text, lang, intent, arg: "", items: [] };
  const unclear = { ...base, intent: "unknown" };
  if (intent === "plan_shop" && p.intent !== "plan_shop") return unclear;
  if (intent === "remind_done" && p.intent !== "remind_done") return unclear;
  if (intent === "remind_add") {
    const { time, title } = result;
    if (
      typeof title === "string" &&
      typeof time === "string" &&
      time.length <= 90 &&
      title.trim() &&
      text.toLowerCase().includes(title.toLowerCase()) &&
      /[0-9一二三四五六七八九十每早晚明点周时天月后]|tomorrow|today|morning|night|every|daily|next|demain|mañana|morgen|غدا|내일/i.test(
        text,
      )
    )
      base.schedule = { title, time };
    return safe(base);
  }
  if (!itemChanges.has(intent) && intent !== "check" && intent !== "lasts")
    return base;
  if ((result.items?.length ?? 0) > 16) return unclear;
  for (const i of result.items ?? []) {
    if (
      !i ||
      typeof i.name !== "string" ||
      (i.qty != null && typeof i.qty !== "number") ||
      (i.unit != null && typeof i.unit !== "string")
    )
      return unclear;
    const raw = i.name.trim();
    if (!raw || !text.toLowerCase().includes(raw.toLowerCase())) return unclear;
    const originalUnit = i.unit?.trim().toLowerCase() || "";
    const aliases: Record<string, string> = {
      botellas: "bottle",
      botella: "bottle",
      bouteilles: "bottle",
      bouteille: "bottle",
      flasche: "bottle",
      flaschen: "bottle",
      個: "个",
      パック: "pack",
      팩: "pack",
      병: "bottle",
      袋: "袋",
      docena: "dozen",
      douzaine: "dozen",
      dutzend: "dozen",
      حبات: "个",
    };
    const unit =
      (Object.hasOwn(aliases, originalUnit)
        ? aliases[originalUnit]
        : originalUnit) || null;
    const canonical = unit && Object.hasOwn(data.labels, unit) ? unit : null;
    if (
      unit &&
      !canonical &&
      !Object.hasOwn(data.units, unit) &&
      ![
        "each",
        "piece",
        "count",
        "pcs",
        "个",
        "枚",
        "개",
        "حبة",
        "unité",
        "unidad",
        "stück",
      ].includes(unit)
    )
      return unclear;
    const item = normalize(
      raw,
      i.qty ?? null,
      unit && (canonical || Object.hasOwn(data.units, unit)) ? unit : null,
    );
    if (extra(lang)) {
      const translated = Object.entries(vocab.names).find(
        ([, names]) => names[lang].toLowerCase() === raw.toLowerCase(),
      );
      const existing = p.items.find(
        (x) => x.name.toLowerCase() === raw.toLowerCase(),
      );
      item.key = existing?.key ?? translated?.[0] ?? item.key;
    }
    if (
      item.qty != null &&
      !/[\d٠-٩零一二两三四五六七八九十半打]|(?:带|买|添|拿)(?:瓶|包|袋|盒)|(?:^|\s)(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|dozen|couple|few|un|una|uno|dos|tres|une|deux|trois|ein|eine|zwei|drei|sechs|douzaine|docena|dutzend)\b/i.test(
        text,
      )
    )
      return unclear;
    const stated = p.items.find((x) => x.key === item.key);
    if (stated?.qty != null && item.qty !== stated.qty) return unclear;
    base.items.push(item);
  }
  if (intent === "check" && !base.items.length) return unclear;
  return safe(base);
}
export type Tier = "nebius" | (typeof AG_MODELS)[number] | "workers" | "rules";
export interface Attempt {
  source: Tier;
  failure?: string;
  raw?: string;
}
export async function resolveIntent(
  text: string,
  env: Env,
  only?: Tier,
  trace?: Attempt[],
  // Total time for all model tiers. Linq needs a reply within 15 s.
  budgetMs = 17000,
) {
  const p = parse(text);
  if (only === "rules" || (!only && fast(p)))
    return { parsed: p, source: "rules" };
  const deadline = Date.now() + budgetMs;
  const providers: [Tier, (ms: number) => Promise<Prediction>][] = [];
  const { NEBIUS_API_KEY, AG_API_KEY, AG_BASE_URL, AI } = env;
  if (NEBIUS_API_KEY)
    providers.push([
      "nebius",
      (ms) =>
        completion(
          "https://api.tokenfactory.nebius.com",
          NEBIUS_MODEL,
          NEBIUS_API_KEY,
          text,
          ms,
        ),
    ]);
  if (AG_API_KEY && AG_BASE_URL === "https://ag.taild0f3e.ts.net")
    for (const model of AG_MODELS)
      providers.push([
        model,
        (ms) => completion(AG_BASE_URL, model, AG_API_KEY, text, ms),
      ]);
  if (AI) providers.push(["workers", (ms) => infer(AI, text, ms)]);
  for (const [index, [source, run]] of providers.entries()) {
    if (only && source !== only) continue;
    const reserve = only ? 0 : 2500 * (providers.length - index - 1);
    const ms = Math.min(6500, deadline - Date.now() - reserve);
    if (ms < 500) break;
    try {
      const prediction = await run(ms);
      const proposed = fromPrediction(p, prediction);
      // A clear request to read the shopping list must never edit it.
      const parsed = directQuery(text) === "shopping" ? p : proposed;
      trace?.push({ source, raw: modelIntents[prediction.intent] });
      return { parsed, source };
    } catch (err) {
      const reason = classifyFailure(err);
      trace?.push({ source, failure: reason });
      console.warn(
        source === "workers"
          ? "butler.ai_fallback"
          : "butler." + source + "_fallback",
        reason,
      );
      if (only) return { parsed: p, source: "failed", reason };
    }
  }
  return { parsed: p, source: only ? "unconfigured" : "rules" };
}
export async function interpret(text: string, env: Env): Promise<Parsed> {
  if (!env.AI && !env.NEBIUS_API_KEY && !env.AG_API_KEY)
    return safe(await legacy(text, env));
  return (await resolveIntent(text, env)).parsed;
}
