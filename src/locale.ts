import languages from "./languages.json";
import phrases from "./phrases.json";
import translations from "./translations.json";
export type Lang = keyof typeof languages;
export type Extra = Exclude<Lang, "en" | "zh">;
export const extra = (l: Lang): l is Extra => l !== "en" && l !== "zh";
export function phrase(l: Extra, key: keyof typeof phrases) {
  return phrases[key][l];
}
export function translated(
  l: Lang,
  group: keyof typeof translations,
  key: string,
) {
  const table: Record<string, Record<Extra, string>> = translations[group];
  if (extra(l) && Object.hasOwn(table, key)) return table[key][l];
}
export function duration(l: Lang, n: number, unit = "days") {
  return new Intl.NumberFormat(l, {
    style: "unit",
    unit: unit.replace(/s$/, ""),
    unitDisplay: "long",
    maximumFractionDigits: 1,
  }).format(n);
}
export function detect(text: string): Lang {
  const s = text.normalize("NFKC").toLowerCase().replaceAll("’", "'");
  if (/\p{Script=Hangul}/u.test(s)) return "ko";
  if (
    /[ぁ-ヿ]|^(注文|完了|週間献立|参加|在庫一覧|夕食|朝食|買物|何食べる|献立|招待|卵|残量|毎日|毎週|牛乳|冷蔵庫|家族一覧|夕飯|晩御飯|買物一覧|食材一覧)/u.test(
      s,
    )
  )
    return "ja";
  if (/\p{Script=Han}/u.test(s)) return "zh";
  if (/\p{Script=Arabic}/u.test(s)) return "ar";
  // Short common words such as "use", "plus" and "was" also occur in other languages.
  if (
    /^(?:use |i |we |please |need |used |bought |add |out of |what(?:'s| is| do) |how |do we |remind |order |join |help\b)/.test(
      s,
    )
  )
    return "en";
  const words = s.match(/\p{L}+/gu) ?? [];
  const hints: Record<"es" | "fr" | "de", RegExp> = {
    es: /^(hola|buenos|buenas|días|tardes|noches|gracias|ayuda|necesito|compr[eé]|compramos|comprar|usé|usamos|gast[eé]|tengo|tenemos|queda|quedan|acab[oó]|acabaron|leche|huevos?|lista|compras|inventario|despensa|cena|cenar|comer|qu[eé]|cu[aá]nt[oa]s?|duran|quiero|pedido|pedir|otra|semanal|semana|unirse|recordatorios?|recu[eé]rdame|hecho|resumen|c[oó]digo|familia|familiar|miembros|mi|tienes|est[aá]s|puedes|ma[ñn]ana|por|favor|platos|comida|borrar|cancelar|agrega|a[ñn]ade|a[ñn]adir|falta|hay|pan|activar|desactivar|busco|tomates|arroz|sin|esto|prueba|cocinar|menús?|vaciar|cuánto|amigo|puedo|añadir|tomar|somos|buscando|pueden|podemos|cenamos|refrigerador|nevera|gustaría|desayuno|invitar|invítame|buen|día|tal|tú|español|quieres|comprado|panadería|recomiendas|llevo|consumí|faltan|estoy|hacer|casa)$/u,
    fr: /^(bonjour|bonsoir|salut|coucou|merci|aide|besoin|achet[eé]|achet[eé]s|acheter|utilis[eé]|consomm[eé]|pris|reste|avons|fait|faut|lait|œufs?|oeufs?|liste|courses|inventaire|placard|frigo|r[eé]serves|manger|mange|d[iî]ner|soir|commander|commande|repas|autre|id[eé]e|semaine|hebdomadaire|famille|membres|rejoindre|rappels?|rappelle|bulletin|demain|annuler|supprimer|ajoute|ajouter|activer|d[eé]sactiver|quoi|quel|quels|combien|comment|vous|nous|mon|je|veux|suis|est|plus|du|aujourd|maison|plats?|livraison|cuisiner|poulet|soirée|aidez|français|invitation|souhaite|salutations|peux|avez|aider|dîner|peut|achats|acheté|cuisine|idées|journée|hé|allô|fais|prendre|voudrais|petit|déjeuner|réfrigérateur|pain|terminé|bouteilles)$/u,
    de: /^(hallo|guten|morgen|tag|abend|moin|servus|danke|bitte|hilfe|hilf|ich|wir|was|wie|viel|viele|noch|haben|habe|ist|sind|brauche|brauchen|gekauft|kaufen|verbraucht|benutzt|aufgebraucht|leer|milch|eier?|brot|vorrat|vorräte|bestand|einkaufsliste|abendessen|essen|heute|zum|kochen|bestellen|bestellung|etwas|anderes|wochenplan|wochenmenü|wocheneinkauf|familiencode|beitreten|mitglieder|erinnerungen?|erinnere|erledigt|morgenbericht|löschen|hinzufügen|reichen|reicht|zutaten|zuhause|hause|kannst|du|mein|mich|möchte|eine|keine|mehr|die|der|das|und|menü|tomaten|einkaufen|liste|vorratsliste|deutsch|geht|gibt|heißt|kühlschrank|möchten|helfen|soll|sollen|können|hunger|zusammen|zu|gerne|mach|kann|zeig|zeige|muss|nachher)$/u,
  };
  if (/\b(?:ich|wir|bitte|was|wie|hallo|zeige?|mein|eine)\b/.test(s))
    return "de";
  if (/[¿¡ñ]/u.test(s)) return "es";
  if (/[ßäöü]/u.test(s)) return "de";
  if (/[œçàèêû]/u.test(s)) return "fr";
  let best: Lang = "en",
    score = 0;
  for (const l of ["es", "fr", "de"] as const) {
    const n = words.filter((w) => hints[l].test(w)).length;
    if (n > score) {
      best = l;
      score = n;
    }
  }
  return best;
}
