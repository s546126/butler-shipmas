import page from "../src/page.json" with { type: "json" };
import messages from "../src/messages.json" with { type: "json" };
import catalog from "../src/catalog.json" with { type: "json" };
import translations from "../src/translations.json" with { type: "json" };
import labels from "./trial.json" with { type: "json" };

// Reuse the same example commands, item names and replies as the SMS service.
// Only these strings and the two self-contained functions below go to the client.
export function trialCopy(lang) {
  const pick = (dict, keys) =>
    Object.fromEntries(keys.map((key) => [key, dict[key][lang]]));
  const names = ["egg", "tomato", "milk"].map((key) =>
    lang === "en" || lang === "zh"
      ? catalog.names[key][lang === "zh" ? 0 : 1]
      : translations.names[key][lang],
  );
  return {
    ...pick(labels, Object.keys(labels)),
    ...pick(messages, [
      "bought", "bought_crossed", "used", "used_out_tail", "list_head",
      "list_empty", "inv_empty", "inv_head", "restock_soon",
    ]),
    singlePurchases: lang === "zh"
      ? [["买了1个鸡蛋", "买了1鸡蛋"], ["买了1个番茄", "买了1番茄"]]
      : lang === "en"
        ? [["bought 1 egg", "bought 2 eggs"], ["bought 1 tomato", "bought 2 tomatoes"]]
        : [],
    examples: pick(page, ["buy", "use", "out", "inventory", "shopping"]),
    names,
  };
}

export function kitchen(t, pantry = { eggs: 0, tomatoes: 0, used: 0 }, list = new Set()) {
  const [egg, tomato, milk] = t.names;
  const normalize = (s) => s.normalize("NFKC").toLowerCase()
    .replace(/[٠-٩]/gu, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[’']/g, "'").replace(/(\d)\s+(?=\d)/g, "$1_")
    .replace(/\s+/g, "").replace(/[?？!！。.]$/, "");
  const pattern = (s) => normalize(s).replace(/[0-9]+/g, "#");
  const format = (key, items) => t[key].replace("{items}", items);
  const stock = () => [
    pantry.eggs && egg + " × " + pantry.eggs, pantry.tomatoes && tomato + " × " + pantry.tomatoes,
  ].filter(Boolean).join(" · ");
  const groceries = () => [...list].join(" · ");
  function reply(input) {
    const command = Object.keys(t.examples).find(
      (key) => pattern(t.examples[key]) === pattern(input),
    );
    const quantity = normalize(input).match(/[0-9]+/g)?.map(Number) ?? [];
    if (
      normalize(input).includes("#") ||
      quantity.some((n) => n < 1 || n > 999) ||
      (command === "buy" && quantity.length !== 2)
    ) return t.hint;
    // Support separate batches without forcing an unrelated second purchase.
    if (!command && quantity.length === 1) {
      const match = t.singlePurchases.findIndex((phrases) =>
        phrases.some((phrase) => pattern(phrase) === pattern(input)),
      );
      if (match >= 0) {
        const eggs = match === 0;
        const name = eggs ? egg : tomato;
        pantry[eggs ? "eggs" : "tomatoes"] += quantity[0];
        return format("bought", name + " +" + quantity[0]) +
          (list.delete(name) ? "\n" + format("bought_crossed", name) : "");
      }
    }
    if (command === "buy") {
      pantry.eggs += quantity[0];
      pantry.tomatoes += quantity[1];
      const added = egg + " +" + quantity[0] + " · " + tomato + " +" + quantity[1];
      const crossed = [egg, tomato].filter((name) => list.delete(name));
      return format("bought", added) +
        (crossed.length ? "\n" + format("bought_crossed", crossed.join(" · ")) : "");
    }
    if (command === "use") {
      if (!pantry.eggs) return t.examples.buy;
      if (quantity.length !== 1 || quantity[0] > pantry.eggs) return t.inv_head + " " + stock();
      pantry.eggs -= quantity[0];
      pantry.used += quantity[0];
      const result = format("used", egg + " −" + quantity[0]);
      if (!pantry.eggs) {
        list.add(egg);
        return result + format("used_out_tail", egg);
      }
      // A demo represents one day's activity. Match pantry.ts's two-day hint.
      return result + (pantry.eggs <= pantry.used * 2 ? "\n" + format("restock_soon", egg) : "");
    }
    if (command === "inventory") return stock() ? t.inv_head + " " + stock() : t.inv_empty;
    if (command === "out") list.add(milk);
    if (command === "shopping" || command === "out")
      return list.size ? t.list_head + " " + groceries() : t.list_empty;
    return t.hint;
  }
  return { reply, stock, groceries, canUse: () => pantry.eggs > 0 };
}

function mountTrial(t, create) {
  const byId = (id) => document.getElementById(id);
  const dialog = byId("trial");
  if (typeof dialog.showModal !== "function") return;
  const log = byId("trial-log");
  const input = byId("trial-input");
  const open = byId("trial-open");
  let model;
  function bubble(text, side) {
    const row = document.createElement("div");
    row.className = "b " + side;
    row.dir = "auto";
    row.textContent = text;
    log.append(row);
    if (log.childElementCount > 24) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
  }
  function refresh() {
    byId("trial-stock").textContent = model.stock() || "—";
    byId("trial-list").textContent = model.groceries() || "—";
    byId("trial-use").disabled = !model.canUse();
    input.value = "";
  }
  function reset() {
    model = create(t);
    log.replaceChildren();
    bubble(t.hint, "bot");
    refresh();
  }
  function send(text) {
    if (!text.trim()) return;
    bubble(text.trim(), "me");
    bubble(model.reply(text), "bot");
    refresh();
  }
  for (const [key, text] of Object.entries(t.examples))
    byId("trial-" + key).onclick = () => send(text);
  byId("trial-reset").onclick = reset;
  byId("trial-close").onclick = () => dialog.close();
  byId("trial-form").onsubmit = (event) => {
    event.preventDefault();
    send(input.value);
  };
  open.onclick = () => {
    dialog.showModal();
    log.scrollTop = log.scrollHeight;
  };
  reset();
  open.hidden = false;
  if (location.hash === "#try") open.click();
}

export function renderTrial(lang, escape) {
  const t = trialCopy(lang);
  const data = JSON.stringify(t).replaceAll("<", "\\u003c");
  const choices = Object.entries(t.examples)
    .map(([key, text]) => `<button id="trial-${key}">${escape(text)}</button>`)
    .join("\n");
  return `<dialog id="trial" aria-labelledby="trial-title" aria-describedby="trial-local">
<div class="trial-top">
<h2 id="trial-title" tabindex="-1" autofocus>${escape(t.title)}</h2>
<button id="trial-reset">${escape(t.reset)}</button>
<button id="trial-close" aria-label="${escape(t.close)}">×</button>
</div>
<p id="trial-local">${escape(t.local)}</p>
<div class="trial-stats">
<div>${escape(t.inv_head)} <b id="trial-stock"></b></div>
<div>${escape(t.list_head)} <b id="trial-list"></b></div>
</div>
<div id="trial-log" role="log" tabindex="0" aria-label="${escape(t.title)}"></div>
<div class="trial-choices">${choices}</div>
<form id="trial-form" autocomplete="off">
<input id="trial-input" type="text" maxlength="120" placeholder="${escape(t.examples.buy)}" aria-label="${escape(t.hint)}">
<button>${escape(t.run)}</button>
</form></dialog>
<script>
(${mountTrial})(${data}, ${kitchen});
</script>`;
}
