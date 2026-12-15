// Run after node scripts/site.mjs with node --test scripts/check-trial.mjs.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import languages from "../src/languages.json" with { type: "json" };
import { kitchen, trialCopy } from "./trial.mjs";

for (const lang of Object.keys(languages)) {
  const t = trialCopy(lang);
  const { buy, use, inventory, out, shopping } = t.examples;
  const [egg, tomato, milk] = t.names;

  test(lang + " · stock, depletion, shopping and restocking", () => {
    const home = kitchen(t);
    assert.equal(home.reply(inventory), t.inv_empty);
    assert.equal(home.reply(shopping), t.list_empty);
    home.reply(buy);
    assert.equal(home.stock(), egg + " × 12 · " + tomato + " × 3");
    assert.ok(home.reply(use).includes(t.restock_soon.replace("{items}", egg)));
    assert.equal(home.stock(), egg + " × 8 · " + tomato + " × 3");
    home.reply(use.replace("4", "8"));
    assert.equal(home.canUse(), false);
    assert.equal(home.groceries(), egg);
    home.reply(out);
    home.reply(out);
    assert.equal(home.groceries(), egg + " · " + milk);
    home.reply(buy);
    assert.equal(home.groceries(), milk);
    assert.equal(home.stock(), egg + " × 12 · " + tomato + " × 6");
    assert.equal(home.reply(shopping), t.list_head + " " + milk);
    assert.equal(kitchen(t).groceries(), "");
  });

  test(lang + " · custom amounts and invalid messages", () => {
    const home = kitchen(t);
    home.reply(buy.replace("12", "８").replace("3", "٢"));
    assert.equal(home.stock(), egg + " × 8 · " + tomato + " × 2");
    for (const n of ["", "0", "-2", "2.5", "0 7", "9", "1000", "#", "＃"])
      home.reply(use.replace("4", n));
    assert.equal(home.reply("<b>hi</b>"), t.hint);
    assert.equal(home.stock(), egg + " × 8 · " + tomato + " × 2");
    assert.equal(home.groceries(), "");
  });

  test(lang + " · built inline trial works without network or storage", () => {
    const html = readFileSync(new URL("../public/" + lang + ".html", import.meta.url), "utf8");
    const script = html.match(/<\/dialog>\s*<script>([\s\S]*?)<\/script>/)[1];
    const nodes = new Map(
      Array.from(html.matchAll(/ id="(trial[-\w]*)"/g), ([, id]) => [id, {}]),
    );
    const byId = (id) => nodes.get("trial-" + id);
    const log = [];
    Object.assign(byId("log"), {
      replaceChildren() { log.length = 0; },
      append(row) { log.push(row); },
    });
    const document = {
      getElementById: (id) => nodes.get(id),
      createElement: () => ({}),
    };
    const dialog = nodes.get("trial");
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    byId("open").click = () => byId("open").onclick();
    runInNewContext(script, { document, location: { hash: "#try" } });
    assert.equal(dialog.open, true);
    byId("close").onclick();
    assert.equal(dialog.open, false);
    byId("open").click();
    assert.equal(dialog.open, true);
    assert.equal(byId("open").hidden, false);
    assert.equal(byId("use").disabled, true);
    byId("buy").onclick();
    assert.equal(byId("use").disabled, false);
    byId("input").value = use.replace("4", "12");
    let prevented = false;
    byId("form").onsubmit({ preventDefault() { prevented = true; } });
    assert.ok(prevented);
    assert.equal(byId("list").textContent, egg);
    assert.equal(byId("use").disabled, true);
    assert.equal(log.length, 5);
    byId("reset").onclick();
    assert.equal(log.length, 1);
    assert.equal(byId("list").textContent, "—");
    assert.equal(byId("stock").textContent, "—");
  });
}

for (const [lang, one, two, use] of [
  ["zh", "买了12个鸡蛋", "买了6个鸡蛋", "用了4个鸡蛋"],
  ["en", "bought 12 eggs", "bought 6 eggs", "used 4 eggs"],
]) {
  test(lang + " · report separate purchases without adding tomatoes", () => {
    const copy = trialCopy(lang);
    const home = kitchen(copy);
    home.reply(one);
    home.reply(two);
    assert.equal(home.stock(), copy.names[0] + " × 18");
    home.reply(use);
    assert.equal(home.stock(), copy.names[0] + " × 14");
  });
}
