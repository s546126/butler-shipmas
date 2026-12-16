// The text conversation that sets up a member's personal arrival Shortcut:
// name → store brand → zip code → one of the three nearest stores (from
// OpenStreetMap) → a Shortcut signed for them on the Mac signer. Each step
// is a short text; "取消" / "quit setup" leaves at any point (never
// "cancel": carriers and Butler treat CANCEL as an opt-out, like STOP) and the state is
// forgotten after 30 minutes.

import type { GuardClient, Person, Place, Setup } from "./preview-guard";
import { LIMITS } from "./preview-guard";
import { BRANDS, nearestStores, searchPlaces } from "./store-lookup";

type L = "zh" | "en";
const zh = (l: L) => l === "zh";

export const setupCopy = {
  askName: (l: L) =>
    zh(l)
      ? "到店通知设置（随时回「取消」退出）。先说说怎么称呼你？例如「我是 V」。也可以一句话说完：「我是 V，Costco 94043」。"
      : "Arrival alert setup (text \"quit setup\" to stop). What should your family call you? For example \"I'm V\". Or say it all at once: \"I'm V, Costco 94043\".",
  askBrand: (l: L, name: string) =>
    zh(l)
      ? `${name}，你常去哪家超市？回编号：${BRANDS.map((b, i) => `${i + 1} ${b}`).join(" · ")}；其他店直接回店名。`
      : `${name}, which store do you usually go to? Reply with a number: ${BRANDS.map((b, i) => `${i + 1} ${b}`).join(" · ")}. Or type the store's name.`,
  askZip: (l: L, brand: string) =>
    zh(l) ? `${brand} 那家店附近的邮编是多少？（5 位数字）` : `What's the zip code near that ${brand}? (5 digits)`,
  badZip: (l: L) => (zh(l) ? "请回 5 位数字的邮编，例如 94043。" : "Please reply with a 5-digit zip code, e.g. 94043."),
  options: (l: L, list: Place[]) =>
    (zh(l) ? "回编号确认是哪一家：\n" : "Which one? Reply with its number:\n") +
    list.map((p, i) => `${i + 1}) ${p.brand} · ${p.address}${p.km !== undefined ? (zh(l) ? `（约 ${p.km} km）` : ` (${p.km} km)`) : ""}`).join("\n") +
    (zh(l)
      ? "\n都不对就回 0，或直接回店的地址。（地址来自 OpenStreetMap）"
      : "\nNone of these? Reply 0, or send the store's address. (Addresses from OpenStreetMap)"),
  none: (l: L, brand: string, zip: string) =>
    zh(l)
      ? `邮编 ${zip} 附近没找到 ${brand}。可以直接回店的地址，或「店名 城市」，例如「${brand} Mountain View」。`
      : `I couldn't find a ${brand} near ${zip}. Send the store's address, or its name and city, e.g. "${brand} Mountain View".`,
  noneAgain: (l: L) =>
    zh(l)
      ? "还是没找到。换个写法再试，比如完整地址；或回「取消」。"
      : "Still nothing. Try the full address, or text \"quit setup\".",
  lookupFailed: (l: L) =>
    zh(l) ? "地图查询暂时不可用，请稍后再回一次邮编。" : "The map lookup isn't available right now. Please send the zip code again in a minute.",
  cancelled: (l: L) => (zh(l) ? "已退出到店设置。" : "Arrival setup cancelled."),
  queued: (l: L, p: Place) =>
    zh(l)
      ? `好的：${p.brand} · ${p.address}。正在生成你的专属快捷指令，一般半分钟，最多几分钟；没收到就回「重发快捷指令」。文件要经 Apple 的签名服务校验，里面有你的称呼和店名。`
      : `Got it: ${p.brand} · ${p.address}. Making your own Shortcut; usually half a minute, at most a few. If nothing arrives, text "resend shortcut". Apple's signing service checks the file, which holds your name and the store.`,
  offline: (l: L, p: Place) =>
    zh(l)
      ? `好的：${p.brand} · ${p.address}。生成专属快捷指令的电脑暂时离线，先发通用版：点下面的快捷指令安装，到店时它会给我发「📍 到店了」。专属版稍后回「重发快捷指令」再拿。`
      : `Got it: ${p.brand} · ${p.address}. The computer that makes personal Shortcuts is offline, so here's the general one: tap it to add it; on arrival it texts me "📍 Arrived". Text "resend shortcut" later for your own version.`,
  personal: (l: L, p: Place) =>
    zh(l)
      ? `这是你的专属「Butler 到店通知」：收件人、你的称呼和 ${p.brand} 都已填好，在店 500 米内才会通知家人，定位只在手机上用。点一下安装，再打开 快捷指令→自动化→新建→到达，位置填「${p.address}」，选「立即运行」并运行它（iOS 17 及以上才有「立即运行」）。第一次在家手动运行会复制地址并提示步骤。换店时请删掉旧的到达自动化和旧快捷指令。`
      : `Here's your own "Butler Arrival": the recipient, your name and ${p.brand} are filled in, and it tells your family only within 500 m of the store. Your location stays on the phone. Tap to add it, then in Shortcuts → Automation → New → Arrive set the location to "${p.address}", choose Run Immediately (iOS 17 or later) and run it. Running it once at home copies the address and shows these steps. Changing stores? Delete the old automation and the old Shortcut.`,
};

export function nameFrom(text: string) {
  const s = text.trim();
  const m = s.match(/^(?:我是|我叫|叫我|i['’]?m|i am|call me|my name is)\s*(.+)$/iu);
  const name = (m ? m[1] : s).replace(/[\u0000-\u001f<>"“”]/g, "").replace(/[。.!！]+$/u, "").trim();
  if (!name || [...name].length > 20 || /^\d+$/.test(name)) return;
  return name;
}

export interface SetupDeps {
  guard: GuardClient;
  lang: L;
  handle: string;
  me?: Person;
  now: number;
  // Queue a personal Shortcut; false when the signer is offline.
  queue: (place: Place, name: string, lang: L) => Promise<boolean>;
  lookup?: typeof nearestStores;
}

export type SetupReply = { answer: string; generic?: boolean; done?: true };

const save = (d: SetupDeps, setup: Setup | null, extra: Partial<Person> & { retire?: boolean } = {}) =>
  d.guard.call({ op: "person-set", handle: d.handle, setup, ...(extra as object) });

// Pick a name, a brand and a zip code out of one text, e.g. "我是 V，Costco
// 94043", "V 1 94043" or "Trader Joe's 94040". Unclaimed words are a name
// only where a name is expected.
export function extract(text: string, wantName: boolean) {
  let rest = " " + text.trim() + " ";
  const zip = rest.match(/(?<!\d)(\d{5})(?!\d)/)?.[1];
  if (zip) rest = rest.replace(zip, " ");
  let brand = BRANDS.find((b) => rest.toLowerCase().includes(b.toLowerCase()));
  if (brand) rest = rest.replace(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
  else {
    const n = rest.match(/(?<![\d.])\s([1-8])\s(?![\d.])/);
    if (n) {
      brand = BRANDS[Number(n[1]) - 1];
      rest = rest.replace(n[0], " ");
    }
  }
  const said = rest.match(/(?:我是|我叫|叫我|i['’]?m|i am|call me|my name is)\s*([^,，;；。.!！]{1,20})/iu)?.[1];
  const left = rest.replace(/[,，;；。.!！]/g, " ").replace(/\s+/g, " ").trim();
  const name = said ? nameFrom(said) : wantName && left ? nameFrom(left) : undefined;
  return { name, brand, zip };
}

const osmWait = (d: SetupDeps) => async () => {
  const slot = await d.guard.call({ op: "osm-slot", now: Date.now() });
  const ms = slot.ok ? (slot.wait ?? 0) : 1100;
  if (ms > 0) await new Promise((r) => setTimeout(r, Math.min(ms, 5000)));
};

// Move the setup forward as far as the known fields allow.
async function advance(d: SetupDeps, f: { name?: string; brand?: string; zip?: string }): Promise<SetupReply> {
  const lang = d.lang;
  const name = f.name ?? d.me?.name;
  if (f.name && f.name !== d.me?.name) await d.guard.call({ op: "person-set", handle: d.handle, name: f.name });
  d = { ...d, me: { ...d.me, name } };
  if (!name) {
    await save(d, { step: "name", brand: f.brand, zip: f.zip, lang, at: d.now });
    return { answer: setupCopy.askName(lang) };
  }
  if (!f.brand) {
    await save(d, { step: "brand", zip: f.zip, lang, at: d.now });
    return { answer: setupCopy.askBrand(lang, name) };
  }
  if (!f.zip) {
    await save(d, { step: "zip", brand: f.brand, lang, at: d.now });
    return { answer: setupCopy.askZip(lang, f.brand) };
  }
  let found: Place[] | undefined;
  try {
    found = await (d.lookup ?? nearestStores)(f.brand, f.zip, osmWait(d));
  } catch {
    await save(d, { step: "zip", brand: f.brand, lang, at: d.now });
    return { answer: setupCopy.lookupFailed(lang) };
  }
  if (!found?.length) {
    await save(d, { step: "query", brand: f.brand, lang, at: d.now });
    return { answer: setupCopy.none(lang, f.brand, f.zip) };
  }
  await save(d, { step: "pick", brand: f.brand, options: found, lang, at: d.now });
  return { answer: setupCopy.options(lang, found) };
}

export async function startSetup(d: SetupDeps, rest?: string, force = false): Promise<SetupReply> {
  const f = extract(rest ?? "", true);
  // "resend shortcut" with a saved store goes straight to signing.
  if (force && d.me?.place && d.me?.name) return finish(d, d.me.place, d.me.name);
  return advance(d, f);
}

async function finish(d: SetupDeps, place: Place, name: string): Promise<SetupReply> {
  // Any older signed key stops working once the member gets a Shortcut.
  await save(d, null, { place, retire: true });
  const online = await d.queue(place, name, d.lang);
  return online ? { answer: setupCopy.queued(d.lang, place), done: true } : { answer: setupCopy.offline(d.lang, place), generic: true, done: true };
}

// The next step of a setup in progress, or undefined if there is none.
export async function continueSetup(d: SetupDeps, text: string): Promise<SetupReply | undefined> {
  const s = d.me?.setup;
  if (!s || d.now - s.at > LIMITS.setupTtlMs) return;
  const t = text.trim();
  // Keep answering in the language the setup started in.
  d = { ...d, lang: s.lang ?? d.lang };
  if (/^(?:取消|退出|退出设置|quit setup|exit setup|never mind)$/i.test(t)) {
    await save(d, null);
    return { answer: setupCopy.cancelled(d.lang) };
  }
  if (s.step === "pick") {
    if (t === "0") return advance(d, { name: d.me?.name });
    const chosen = /^\d$/.test(t) ? s.options?.[Number(t) - 1] : undefined;
    if (chosen) return finish(d, chosen, d.me?.name ?? "");
    if (!/\p{L}/u.test(t)) return { answer: setupCopy.options(d.lang, s.options ?? []) };
    // Anything else is an address or "store city" to search for.
  }
  if (s.step === "query" || s.step === "pick") {
    let found: Place[] = [];
    try {
      found = await searchPlaces(t, s.brand ?? "", osmWait(d));
    } catch {
      return { answer: setupCopy.lookupFailed(d.lang) };
    }
    if (!found.length) return { answer: setupCopy.noneAgain(d.lang) };
    await save(d, { step: "pick", brand: s.brand, options: found, lang: d.lang, at: d.now });
    return { answer: setupCopy.options(d.lang, found) };
  }
  const f = extract(t, s.step === "name");
  if (s.step === "brand" && !f.brand && t.length <= 40 && !/^\d+$/.test(t) && !f.zip)
    f.brand = t.replace(/[\u0000-\u001f<>]/g, "");
  if (s.step === "zip" && !f.zip && !f.brand) return { answer: setupCopy.badZip(d.lang) };
  if (s.step === "name" && !f.name && !d.me?.name) return { answer: setupCopy.askName(d.lang) };
  return advance(d, { name: f.name, brand: f.brand ?? s.brand, zip: f.zip ?? s.zip });
}
