// Run with playwright-core available and Chrome installed, or set CHROMIUM.
// Fake origin, synthetic SMS and local D1. No external requests or real photos.
import { chromium } from "playwright-core";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const origin = "https://stores.invalid";
const result = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: "butler",
        modules: true,
        script: result.outputFiles[0].text,
        compatibilityDate: "2026-12-01",
        d1Databases: ["DB"],
        bindings: { MOCK: "true", EXPORT_ORIGIN: origin },
      },
    ],
  }),
);
let browser;
try {
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations")
    .filter((s) => s.endsWith(".sql"))
    .sort()) {
    const parts = readFileSync("migrations/" + file, "utf8")
      .replace(/--.*/g, "")
      .split(/;(?!\s*END;)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(parts.map((q) => db.prepare(q)));
  }
  const submit = async (path, body, authorization = "") =>
    mf.dispatchFetch(origin + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(body),
    });
  const sms = async (text) =>
    (await (await submit("/mock/message", { text, from: "sample" })).json())
      .replies[0];
  await sms("need 2 bags of rice");
  await sms("set store rice = Costco");
  browser = await chromium.launch(
    process.env.CHROMIUM
      ? { executablePath: process.env.CHROMIUM }
      : { channel: "chrome" },
  );
  for (const zh of [true, false]) {
    const c = await browser.newContext({
      locale: zh ? "zh-CN" : "en-US",
      viewport: { width: 375, height: 812 },
      hasTouch: true,
      isMobile: true,
    });
    const errors = [];
    await c.route("**/*", async (route) => {
      const req = route.request();
      if (req.url() !== origin + "/stores") {
        errors.push("off-site request");
        return route.abort();
      }
      const res = await mf.dispatchFetch(req.url(), {
        method: req.method(),
        body: req.postData() ?? undefined,
        headers: req.headers(),
      });
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: await res.text(),
      });
    });
    const page = await c.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) =>
      d.accept(d.type() === "prompt" ? "West" : undefined),
    );
    const link = (await sms(zh ? "常用门店" : "favorite stores")).split(
      "\n",
    )[1];
    await page.goto(link);
    assert.equal(page.url(), origin + "/stores");
    assert(await page.locator("#manage").isHidden());
    await page.tap("#open");
    await page.fill("#store", "Costco");
    await page.fill("#label", "North");
    await page.tap("#add button");
    await page.locator("article button").nth(1).tap();
    await page.getByText("West", { exact: true }).waitFor();
    await page.tap("article button.primary");
    await page.waitForSelector("#recipe");
    const auth = await page.inputValue("#auth"),
      storeId = await page.inputValue("#storeId");
    for (const step of ["arrive", "leave"]) {
      assert.equal(
        await page.inputValue("#" + step),
        origin + "/stores/" + step,
      );
      const res = await submit("/stores/" + step, { storeId }, auth);
      const data = await res.json();
      assert(data.notify);
      if (step === "arrive") assert.match(data.list, /rice 2/);
      else assert.match(data.message, zh ? /小票/ : /receipt/);
    }
    await page.tap("#hide");
    assert.equal(await page.inputValue("#auth"), "");
    await page.getByText(zh ? "撤销我的授权" : "Revoke my key").tap();
    await page.waitForFunction(
      () => document.querySelectorAll("article button").length === 3,
    );
    assert.equal(
      (await submit("/stores/arrive", { storeId }, auth)).status,
      401,
    );
    await page.tap("article button.danger");
    await page.waitForSelector("article", { state: "detached" });
    assert(
      page.url() === origin + "/stores" &&
        (await page.evaluate(
          () => document.documentElement.scrollWidth <= 375,
        )),
    );
    assert.deepEqual(errors, []);
    await c.close();
    console.log(
      "PASS local store admin, pair, arrive, leave and revoke",
      zh ? "zh" : "en",
    );
  }
} finally {
  await browser?.close();
  await mf.dispose();
}
