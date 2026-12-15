import type { Store } from "./core";
import { digest } from "./private-links";
import { readExport } from "./shopping-export";

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, noarchive",
  "x-content-type-options": "nosniff",
};

export async function checklistData(
  db: Store,
  body: { token?: unknown; checked?: unknown } | null,
) {
  const token = body?.token;
  const fail = (status: number) => new Response(null, { status, headers });
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return fail(410);
  const checked = body?.checked;
  if (checked !== undefined) {
    if (
      !Array.isArray(checked) ||
      !checked.length ||
      checked.length > 250 ||
      checked.some((id) => typeof id !== "string" || !/^[\w-]{1,64}$/.test(id))
    )
      return fail(400);
    // Scope every deletion in the write itself. A re-added item has a new export_id.
    await db.run(
      `DELETE FROM shopping WHERE export_id IN (${checked.map(() => "?").join(",")})
     AND EXISTS (SELECT 1 FROM shopping_exports e JOIN members m
     ON m.handle=e.handle AND m.household_id=e.household_id AND m.opted_out=0
     WHERE e.digest=? AND e.expires_at>? AND e.handle LIKE 'shipmas:%'
     AND e.household_id=shopping.household_id AND (e.store IS NULL OR e.store=shopping.store))`,
      ...checked,
      await digest(token),
      db.now,
    );
  }
  const list = await readExport(db, token, true);
  return list
    ? Response.json(
        {
          items: list.items.map(({ id, title, category }) => ({
            id,
            title,
            category,
          })),
          store: list.store,
        },
        { headers },
      )
    : fail(410);
}

export const checkStyle = `
#check{background:white;border:1px solid #e4e5dc;border-radius:24px;padding:20px;margin:20px 0;color:#23382f}
#check .meter{display:flex;align-items:center;gap:12px;margin:12px 0}
#check progress{accent-color:#14734e;width:100%;flex:1;height:12px}
#check label{display:flex;align-items:center;gap:12px;padding:11px 2px;border-bottom:1px solid #edf0ea;cursor:pointer;overflow-wrap:anywhere}
#check input{flex:none;min-height:0;width:24px;height:24px;accent-color:#14734e;margin:0;padding:0}
#check input:checked+span{text-decoration:line-through;color:#68736e}
#check h2{font-size:21px;margin:0}#check h3{font-size:14px;color:#577060;margin:14px 0 0}
#check .actions{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 8px}
#check button{font:inherit;font-weight:600;border-radius:14px;border:0;background:#edf3ee;color:#18563e;padding:11px 14px;cursor:pointer}
#check button.primary{background:#146244;color:white;flex:1}
#check button:disabled{opacity:.5;cursor:default}
#check small{display:block;color:#56665d;font-size:14px;margin-top:6px}
#check textarea{width:100%;font:inherit}
#check a{display:inline-block;margin-top:12px;color:#125b9d;font-weight:600}
#check [hidden]{display:none}
`;
const demo = {
  zh: [
    "试试勾选采购清单",
    "示例清单 · 不会发短信或更改家庭清单",
    "鸡蛋 × 12",
    "酸菜包",
    "牛奶",
    "复制清单",
    "重置",
    "已复制",
    "发短信导出我的清单",
    "已选中，请手动复制",
  ],
  en: [
    "Try a shopping checklist",
    "Sample only · No texts or family updates",
    "Eggs × 12",
    "Steamed buns",
    "Milk",
    "Copy list",
    "Reset",
    "Copied",
    "Text to export my list",
    "Selected · Copy manually",
  ],
  es: [
    "Prueba la lista",
    "Ejemplo sin mensajes ni cambios familiares",
    "Huevos × 12",
    "Pan",
    "Leche",
    "Copiar",
    "Reiniciar",
    "Copiado",
    "Exportar por SMS",
    "Copia la selección",
  ],
  fr: [
    "Testez la liste",
    "Exemple sans SMS ni modification familiale",
    "Œufs × 12",
    "Pain",
    "Lait",
    "Copier",
    "Réinitialiser",
    "Copié",
    "Exporter par SMS",
    "Copiez la sélection",
  ],
  de: [
    "Liste ausprobieren",
    "Beispiel ohne SMS oder Änderungen",
    "Eier × 12",
    "Brot",
    "Milch",
    "Kopieren",
    "Zurücksetzen",
    "Kopiert",
    "Per SMS exportieren",
    "Auswahl kopieren",
  ],
  ja: [
    "買い物リストを試す",
    "サンプルです。送信・共有はされません",
    "卵 × 12",
    "パン",
    "牛乳",
    "コピー",
    "リセット",
    "コピー済み",
    "SMSで書き出す",
    "選択部分をコピーしてください",
  ],
  ko: [
    "장보기 목록 체험",
    "예시 · 문자 전송 및 가족 목록 변경 없음",
    "달걀 × 12",
    "빵",
    "우유",
    "복사",
    "초기화",
    "복사됨",
    "문자로 내보내기",
    "선택한 내용을 복사하세요",
  ],
  ar: [
    "جرّب قائمة التسوق",
    "مثال فقط بدون رسائل أو تعديل قائمة العائلة",
    "بيض × 12",
    "خبز",
    "حليب",
    "نسخ",
    "إعادة ضبط",
    "تم النسخ",
    "تصدير برسالة",
    "انسخ النص المحدد",
  ],
};
export function card(lang: keyof typeof demo, line?: string, live = false) {
  const [title, note, a, b, c, copy, reset, copied, sms, manual] = demo[lang];
  const zh = lang === "zh";
  return `<section id="check" data-copied="${copied}" data-manual="${manual}" data-live="${live}">
 <h2>${live ? (zh ? "采购清单" : "Shopping list") : title}</h2>
 <small>${live ? (zh ? "链接 10 分钟内有效，请勿转发。勾选后点同步，从家庭清单移除已买项，不增加库存。" : "Private link · 10 min. Sync removes checked items from the family list without changing stock.") : note}</small>
 <div class="meter"><progress max="3" value="0" aria-labelledby="score"></progress><b id="score">0 / 3</b></div>
 <div id="goods">${live ? "" : [a, b, c].map((t) => `<label><input type="checkbox"><span>${t}</span></label>`).join("")}</div>
 <div class="actions">${live ? `<button id="sync" class="primary" disabled>${zh ? "同步已买项" : "Sync checked"}</button>` : ""}
 <button id="copy-list" class="${live ? "" : "primary"}">${copy}</button><button id="clear-list">${reset}</button></div>
 <small id="feedback" role="status"></small><textarea hidden readonly rows="5" aria-label="${copy}"></textarea>
 ${line ? `<a href="sms:${line}?&amp;body=${encodeURIComponent(zh ? "导出采购清单" : "Export shopping list")}">${sms} ↗</a>` : ""}
 </section><script defer src="/checklist.js?v=1"></script>`;
}
export function checklistPage(req: Request) {
  const lang =
    new URL(req.url).searchParams.get("lang") === "zh" ||
    /^zh/i.test(req.headers.get("accept-language") ?? "")
      ? "zh"
      : "en";
  return new Response(
    req.method === "HEAD"
      ? null
      : `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="apple-itunes-app" content="app-clip-bundle-id=app.vvtao.butler.Clip, app-clip-display=card"><title>Butler · ${lang === "zh" ? "采购清单" : "Shopping list"}</title><style>*{box-sizing:border-box}body{background:#faf8f4;font:17px/1.5 system-ui;margin:0 auto;padding:26px 16px;max-width:600px;color:#325845}${checkStyle}</style><main><strong>Butler</strong>${card(lang, undefined, true)}</main></html>`,
    {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      },
    },
  );
}
