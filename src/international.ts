import type { Parsed } from "./parser";
import type { Item } from "./core";
import type { Extra } from "./locale";
import vocab from "./translations.json";
import data from "./catalog.json";
import copy from "./page.json";
const commands = [
  "inventory",
  "shopping",
  "recipe",
  "swap",
  "menu_week",
  "plan_shop",
  "order",
  "takeout",
  "remind_list",
  "remind_done",
  "briefing_off",
  "briefing_on",
  "invite",
  "help",
] as const;
const clean = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[¿¡?!！。？،؟.,]+$/g, "")
    .replace(/^[¿¡]/, "")
    .replace(/[ً-ٟ]/g, "")
    .replace(/[٠-٩]/g, (n) => String(n.charCodeAt(0) - 1632))
    .trim();
const simple: Record<string, RegExp> = {
  help: /^(hola|buen[ao]s? (días|dias|tardes|noches)|ayuda|こんにちは|こんばんは|おはようございます|使い方|안녕(하세요)?|도와줘|مرحبا|أهلا|السلام عليكم|bonjour|salut|bonsoir|aide|hallo|guten (morgen|tag|abend)|hilfe|moin)$/,
  members: /^(miembros|家族一覧|가족 목록|أفراد العائلة|membres|mitglieder)$/,
  clear_list:
    /^(vaciar (la )?lista|リストを空にして|목록 비우기|امسح القائمة|vider la liste|einkaufsliste leeren)$/,
  remind_list:
    /^(mis recordatorios|リマインダー|알림|تذكيراتي|mes rappels|meine erinnerungen)$/,
  shopping:
    /^(lista de (la )?compra|lista|qué (necesitamos|hay que comprar)|買い物(メモ)?|장보기|쇼핑 목록|قائمة المشتريات|liste des courses|courses|einkaufsliste anzeigen)$/,
  inventory:
    /nevera|refrigerador|冷蔵庫|家にある|réfrigérateur|kühlschrank|vorratsliste|inventario|despensa|qué tenemos|que tenemos|en casa$|在庫|冷蔵庫の中|家に何|재고|냉장고|المخزون|ماذا (لدينا|عندنا)|inventaire|en stock|dans le frigo|vorr[aä]t|bestand|was haben wir/,
  plan_shop:
    /compras.*semana|週間.*買い物|일주일.*장|مشتريات الأسبوع|courses.*semaine|wocheneinkauf/,
  menu_week:
    /men[uú].*seman|週間.*(献立|メニュー)|주간.*(식단|메뉴)|الأسبوع|menu.*semaine|menu hebdo|wochen(plan|menü)/,
  takeout:
    /pedir comida|a domicilio|出前|デリバリー|배달|اطلب طعام|توصيل|livraison|commander.*repas|essen bestellen/,
  order:
    /^(hacer (un )?pedido|pedido|pedir|注文する|주문해줘|اطلب|commander|bestellen|instacart)$/,
  recipe:
    /cenamos|qué.*para (la )?cena|何を作|뭐.*먹|ماذا.*نطبخ|déjeuner|sollen wir essen|cenar|comemos|comer|cocinar|cena|menú|夕飯|夕食|晩ご飯|晩ごはん|何食べ|何を食べ|献立|저녁|뭐 먹|메뉴 추천|نأكل|العشاء|عشاء|mange|dîner|ce soir|cuisiner|abendessen|kochen|was .*essen|heute essen/,
  lasts:
    /cu[aá]nto .*dura|cu[aá]nto queda|何日|どのくらい|며칠|كم يكفي|combien de temps|wie lange/,
  remind_add:
    /recu[eé]rdame|リマインド|知らせて|教えて|알려줘|알려 줘|ذكرني|rappelle.moi|erinnere mich/,
};
const actions: Record<string, RegExp> = {
  unneed: /quitar|eliminar|リストから消|목록에서 삭제|احذف|retirer|entfernen/,
  out: /تخلص|انتهى|خلص|使い切|다 먹|نَفِد|terminé|acab[oó]|acabaron|sin |no (hay|queda)|なくな|切れた|다 (썼|떨어)|없어|نفد|خلص|لم يعد|plus de|épuisé|ist (alle|leer|aus)|sind alle|aufgebraucht|keine?.*mehr/,
  bought:
    /compr[eé]|compramos|買った|買ってきた|買いました|購入|샀|구매|اشتريت|اشترينا|acheté|gekauft/,
  used: /consumí|us[eé]|usamos|gast[eé]|使った|使いました|食べた|썼|사용|먹었|استخدمت|استعملت|utilisé|consommé|verbraucht|benutzt/,
  need: /compr[aá] |ajouter|kauf |necesit|comprar|añad|agrega|買いたい|買って|追加|必要|필요|사야|추가|أحتاج|احتاج|أضف|نحتاج|il (me |nous )?faut|besoin|ajout|brauche|kaufen|hinzufügen/,
  check:
    /tenemos|queda|ある|あります|남았|있어|هل |avons|reste|haben wir|wie viel/,
  have: /tengo|家に|있다|لدي|عندي|j'ai|ich habe/,
};
const aliases: Record<string, string> = {
  huevo: "egg",
  tomate: "tomato",
  manzana: "apple",
  patata: "potato",
  plátano: "banana",
  たまご: "egg",
  玉子: "egg",
  ミルク: "milk",
  계란: "egg",
  بيضة: "egg",
  بيضات: "egg",
  لبن: "milk",
  oeuf: "egg",
  oeufs: "egg",
  œuf: "egg",
  pomme: "apple",
  ei: "egg",
  apfel: "apple",
  kartoffel: "potato",
};
function extract(s: string, l: Extra): Item[] {
  const dict: Record<string, string> = { ...aliases };
  for (const [k, v] of Object.entries(vocab.names))
    dict[v[l].toLowerCase()] = k;
  const latin = ["fr", "de", "es"].includes(l);
  const pattern = Object.keys(dict)
    .sort((a, b) => b.length - a.length)
    .join("|");
  const matches = [
    ...s.matchAll(
      new RegExp(
        latin ? "(?<!\\p{L})(?:" + pattern + ")(?!\\p{L})" : pattern,
        "gu",
      ),
    ),
  ];
  return matches.map((m, i) => {
    const before = s.slice(
      i ? matches[i - 1].index! + matches[i - 1][0].length : 0,
      m.index,
    );
    const after = s.slice(m.index! + m[0].length, matches[i + 1]?.index);
    const count = before.match(/(\d+)\s*([^\d]{0,24})$/);
    const tail = after.match(
      /^[をが은는을를 ]*(\d+)\s*(個|本|개|병|袋|パック|봉지)?/,
    );
    const n = (l === "ja" || l === "ko") && tail ? tail[1] : count?.[1];
    const suffix =
      (l === "ja" || l === "ko") && tail
        ? (tail[2] ?? "")
        : (count?.[2] ?? before);
    const dozen = /docena|ダース|다스|دستة|douzaine|dutzend/.test(suffix);
    const wordCount = before.match(
      /(?:^|\s)(un|una|uno|dos|tres|cuatro|cinco|seis|doce|une|deux|trois|quatre|cinq|six|douze|ein|eine|zwei|drei|vier|fünf|sechs|zwölf)\s*(?:(?:docenas?|douzaines?|dutzend|botellas?|bouteilles?|flaschen)\s*(?:de |d')?)?$/,
    )?.[1];
    const words: Record<string, number> = {
      un: 1,
      una: 1,
      uno: 1,
      dos: 2,
      tres: 3,
      cuatro: 4,
      cinco: 5,
      seis: 6,
      doce: 12,
      une: 1,
      deux: 2,
      trois: 3,
      quatre: 4,
      cinq: 5,
      six: 6,
      douze: 12,
      ein: 1,
      eine: 1,
      zwei: 2,
      drei: 3,
      vier: 4,
      fünf: 5,
      sechs: 6,
      zwölf: 12,
    };
    const amount = n ? Number(n) : wordCount ? words[wordCount] : null;
    const unit = /botella|本|병|زجاج|bouteille|flasche/.test(suffix)
      ? "bottle"
      : /caja|パック|팩|علب|boîte|packung/.test(suffix)
        ? "box"
        : /bolsa|袋|봉지|كيس|sac|beutel/.test(suffix)
          ? "bag"
          : /kg|キロ|킬로|كغ/.test(suffix)
            ? "kg"
            : null;
    return {
      key: dict[m[0]],
      name: m[0],
      qty: dozen ? (amount ?? 1) * 12 : amount,
      unit,
    };
  });
}
export function international(text: string, lang: Extra): Parsed {
  const s = clean(text);
  const answer = (intent: string, arg = "", items: Item[] = []): Parsed => ({
    text,
    lang,
    intent,
    arg,
    items,
  });
  for (const key of commands)
    if (s === clean(copy[key][lang])) return answer(key);
  const code = s.match(
    /^(?:unirse|参加|참여|انضم|rejoindre|beitreten)\s*([a-z0-9]{4,8})$/,
  );
  if (code) return answer("join", code[1].toUpperCase());
  if (
    /cancelar recordatorio|リマインダーを削除|알림 취소|إلغاء التذكير|annuler le rappel|erinnerung löschen/.test(
      s,
    )
  )
    return answer("remind_cancel", s.match(/\d+/)?.[0]);
  for (const [platform, re] of data.platformAliases)
    if (new RegExp(re, "i").test(s))
      return answer(
        /compra|買い物|장보기|تسوق|courses|einkauf/.test(s)
          ? "order"
          : "takeout",
        platform,
      );
  if (simple.remind_add.test(s)) return answer("remind_add");
  for (const [intent, re] of Object.entries(simple))
    if (re.test(s))
      return answer(intent, "", intent === "lasts" ? extract(s, lang) : []);
  const items = extract(s, lang);
  if (items.length) {
    for (const [intent, re] of Object.entries(actions))
      if (re.test(s)) return answer(intent, "", items);
    if (items.every((i) => i.qty != null)) return answer("bought", "", items);
  }
  return answer("unknown");
}
