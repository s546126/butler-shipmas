// Offline identity providers and signed fixtures only. Both outbound paths
// are intercepted and Chromium cannot resolve any external host.
import { createRequire } from "node:module";
import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const origin = "https://web.invalid";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "mock", alg: "RS256" };
const bundle = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
let nonce, provider;
const errors = [];
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: "butler",
        modules: true,
        script: bundle.outputFiles[0].text,
        compatibilityDate: "2026-12-01",
        d1Databases: ["DB"],
        bindings: {
          MOCK: "true",
          WEB_ORIGIN: origin,
          GOOGLE_CLIENT_ID: "google-local",
          APPLE_CLIENT_ID: "apple-local",
          GOOGLE_CLIENT_SECRET: "fixture-only",
          APPLE_CLIENT_SECRET: "fixture-only",
        },
        serviceBindings: {
          ASSETS: (r) =>
            new Response(readFileSync("public" + new URL(r.url).pathname), {
              headers: { "content-type": "text/html" },
            }),
        },
        outboundService: async (r) => {
          if (
            [
              "https://appleid.apple.com/auth/keys",
              "https://www.googleapis.com/oauth2/v3/certs",
            ].includes(r.url)
          )
            return Response.json({ keys: [jwk] });
          if (
            r.url !==
            (provider === "apple"
              ? "https://appleid.apple.com/auth/token"
              : "https://oauth2.googleapis.com/token")
          ) {
            errors.push("Unexpected Worker fetch");
            return new Response(null, { status: 400 });
          }
          const data = await r.formData();
          assert.equal(data.get("code"), "fakecode");
          assert.equal(data.get("client_id"), provider + "-local");
          assert.equal(
            data.get("redirect_uri"),
            origin + "/auth/" + provider + "/callback",
          );
          const id_token = await new SignJWT({ nonce })
            .setIssuer(
              provider === "apple"
                ? "https://appleid.apple.com"
                : "https://accounts.google.com",
            )
            .setIssuedAt()
            .setSubject("mock-user")
            .setAudience(provider + "-local")
            .setExpirationTime("5m")
            .setProtectedHeader({ kid: "mock", alg: "RS256" })
            .sign(privateKey);
          return Response.json({ id_token });
        },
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
  const sms = async (text) =>
    (
      await (
        await mf.dispatchFetch(origin + "/mock/message", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, from: "fixture-member" }),
        })
      ).json()
    ).replies[0];
  await sms("bought 12 eggs");
  await sms("need 2 bags of rice");
  await sms("set store rice = Costco");
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "chromium",
    args: [
      "--no-proxy-server",
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  const c = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  for (const id of ["google", "apple"]) {
    provider = id;
    let shareExpected = false;
    const lang = id === "apple" ? "zh" : "en";
    await c.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        if (
          url.origin !==
          (id === "apple"
            ? "https://appleid.apple.com"
            : "https://accounts.google.com")
        ) {
          errors.push("unexpected browser navigation");
          return route.abort();
        }
        const q = url.searchParams;
        nonce = q.get("nonce");
        assert(nonce);
        assert.equal(q.get("client_id"), id + "-local");
        assert.equal(
          q.get("redirect_uri"),
          origin + "/auth/" + id + "/callback",
        );
        return route.fulfill({
          contentType: "text/html",
          body:
            '<a id="allow" href="' +
            q.get("redirect_uri") +
            "?code=fakecode&amp;state=" +
            q.get("state") +
            '">Approve fixture</a>',
        });
      }
      if (
        shareExpected &&
        url.pathname === "/app" &&
        url.searchParams.get("view") === "purchases" &&
        req.method() === "POST"
      ) {
        shareExpected = false;
        const fields = new URLSearchParams(req.postData());
        assert.equal(fields.get("item"), "Fictional " + id + " mug");
        assert.deepEqual([...fields.keys()].sort(), [
          "bestBefore",
          "buyer",
          "guard",
          "id",
          "item",
          "operation",
          "purchased",
          "quantity",
          "revision",
          "shop",
        ]);
        assert(
          !/12\.34|9\.87|11\.50|1\.50|Lower|Private|price|amount|note|refund|card|rebate|match/i.test(
            req.postData(),
          ),
        );
      } else if (
        /Fictional|Private.note|12\.34|9\.87|Lower.Shop|prices\.invalid/.test(
          req.url() + req.postData(),
        )
      )
        errors.push("Unexpected order data in request");
      const res = await mf.dispatchFetch(url.href, {
        method: req.method(),
        headers: await req.allHeaders(),
        body: req.postData() ?? undefined,
        redirect: "manual",
      });
      const headers = Object.fromEntries(res.headers);
      const set = res.headers.getSetCookie();
      if (set.length) headers["set-cookie"] = set.join("\n");
      if (res.status >= 400) errors.push(url.pathname + " " + res.status);
      // Playwright only intercepts the first request of a redirect chain.
      // Follow each 303 as a fresh intercepted GET, preserving the fixture cookies.
      if (res.status === 303) {
        const to = new URL(headers.location, origin);
        assert(
          [
            origin,
            "https://accounts.google.com",
            "https://appleid.apple.com",
          ].includes(to.origin),
        );
        delete headers.location;
        return route.fulfill({
          status: 200,
          headers,
          contentType: "text/html",
          body:
            '<meta http-equiv="refresh" content="0;url=' +
            to.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;") +
            '">',
        });
      }
      return route.fulfill({
        status: res.status,
        headers,
        body: await res.text(),
      });
    });
    const page = await c.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text.slice(0, 120));
    });
    await page.goto(origin + "/?lang=" + lang);
    await page.tap("nav a[href^='/app']");
    await page.tap("form[action^='/auth/" + id + "/start'] button");
    await page.click("#allow");
    await page.waitForSelector("[name=code]");
    const msg = await sms(lang === "zh" ? "网页登录" : "web login");
    await page.fill("[name=code]", msg.split("\n")[1]);
    await page.tap("button.link");
    await page.waitForSelector(".tabs");
    assert.match(await page.innerText("main"), /12/);
    await page.tap("#family-open");
    await page.waitForSelector("#family-rows article");
    const field = (name) => "#family-form [name=" + name + "]";
    if (id === "google") {
      assert.equal(await page.locator("#family-rows article").count(), 1);
      await page.tap(".family-edit");
      for (const key of ["shop", "purchased", "buyer", "bestBefore"])
        assert.equal(await page.inputValue(field(key)), "");
      await page.fill(field("buyer"), "Alex");
      await page.fill(field("shop"), "Test Market");
      await page.fill(field("purchased"), "2020-01-01");
      await page.tap(".family-editor summary");
      await page.fill("#family-days", "7");
      await page.tap("#family-calc");
      assert.equal(await page.inputValue(field("bestBefore")), "2020-01-08");
      await page.tap("#family-save");
      await page.waitForSelector(
        "#family-rows article:has-text('Test Market')",
      );
    }
    await page.tap("#family-filters [data-mode=late]");
    await page.waitForSelector(
      "#family-filters [data-mode=late][aria-pressed=true]",
    );
    assert.match(await page.innerText("#family-rows"), /2020-01-08/);
    assert.match(await page.innerText("#family-rows"), /Alex/);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= 375),
    );
    await page.tap(".tabs a:first-child");
    const receiptLink = page.locator("li .receipt").first();
    const product = await receiptLink.getAttribute("data-item");
    assert.equal(product, lang === "zh" ? "鸡蛋" : "eggs");
    await receiptLink.tap();
    await page.waitForSelector("#rr-form");
    assert.equal(await page.inputValue("#rr-form [name=item]"), product);
    assert.equal(await page.inputValue("#rr-form [name=quantityText]"), "");
    assert.equal(await page.inputValue("#rr-form [name=store]"), "");
    assert.equal(await page.inputValue("#rr-form [name=amount]"), "");
    assert.equal(
      await page.evaluate(() =>
        sessionStorage.getItem("butler.receipt.selection"),
      ),
      null,
    );
    assert(!decodeURI(page.url()).includes(product));
    await page.tap(".rr-close");
    await page.reload();
    assert.equal(await page.locator("#rr-form").count(), 0);
    await page.tap(".tabs a:first-child");
    await page.tap("a.pending");
    await page.getByText("Costco").waitFor();
    assert.match(await page.innerText("main"), /2/);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= 375),
    );
    assert.equal(await page.locator("li .receipt").count(), 0);
    await page.tap(".tabs a[href*=returns]");
    await page.waitForSelector("#rr-sample");
    const scope = await page.getAttribute("#radar", "data-scope");
    const key = "butler.private.return-radar.v2." + scope;
    assert.match(scope, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      null,
    );
    assert.equal(await page.locator("#rr-list article").count(), 0);
    const localKeys = () =>
      page.evaluate(() =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith("butler.private."),
        ),
      );
    // Same browser, same household, same provider subject text, distinct identities.
    assert.equal((await localKeys()).length, id === "apple" ? 1 : 0);
    await page.tap("#rr-add");
    const item = "Fictional " + id + " mug";
    await page.fill(
      "#rr-receipt",
      "Item: " + item + "\nAmount paid: $12.34\nPrivate note: ignore this",
    );
    await page.tap("#rr-parse");
    assert.equal(await page.inputValue("[name=item]"), item);
    await page.fill("#rr-form [name=current]", "9.87");
    await page.fill("#rr-form [name=compareAt]", "Lower Shop");
    await page.fill("#rr-form [name=url]", "https://prices.invalid/mug");
    await page
      .locator("#rr-form details")
      .filter({ has: page.locator("[name=cardAmount]") })
      .locator("summary")
      .tap();
    await page.fill("#rr-form [name=cardAmount]", "1.50");
    await page.fill("#rr-form [name=cardMin]", "11.50");
    await page.check("#rr-verified");
    await page.tap("#rr-save");
    await page.getByText(item).waitFor();
    await page.tap(".tabs a:first-child");
    await page.waitForSelector("li .receipt");
    assert(!(await page.innerText("body")).includes(item));
    assert.equal(await page.locator("#rr-list").count(), 0);
    await page.tap(".tabs a[href*=returns]");
    await page.getByText(item).waitFor();
    assert.equal(await page.locator("#rr-list article").count(), 1);
    assert(
      !(await page.evaluate(
        (k) => localStorage.getItem(k).includes("Private note"),
        key,
      )),
    );
    assert.match(await page.innerText("[data-metric=possible]"), /2\.47/);
    await page.tap("[data-action=match]");
    assert.match(
      await page.inputValue("#rr-request"),
      /Lower Shop.*price match.*2\.47/,
    );
    assert.match(await page.inputValue("#rr-request"), /prices\.invalid/);
    assert.doesNotMatch(
      await page.inputValue("#rr-request"),
      /11\.50|1\.50|card/i,
    );
    await page.check("#rr-submitted");
    await page.tap("#rr-pending");
    await page.tap("[data-action=match]");
    await page.tap("#rr-declined");
    assert.match(await page.innerText("[data-metric=pending]"), /0\.00/);
    assert.match(
      await page.innerText("#rr-list"),
      /差价申请被拒|Match declined/,
    );
    const review = page
      .locator("#rr-list article")
      .getByText(id === "apple" ? "记入家庭" : "Share purchase", {
        exact: true,
      });
    await review.tap();
    assert.equal(await page.inputValue(field("item")), item);
    await page.tap(".family-close");
    assert.equal(shareExpected, false);
    await review.tap();
    await page.fill(field("quantity"), "2 pcs");
    await page.fill(field("purchased"), "2020-01-02");
    shareExpected = true;
    await page.tap("#family-save");
    await page.waitForSelector("#family-rows article:has-text('" + item + "')");
    assert.equal(shareExpected, false);
    assert(
      !/12\.34|9\.87|11\.50|1\.50|Lower Shop|prices\.invalid|Private note/.test(
        await page.innerText("#family-rows"),
      ),
    );
    await page.tap(".tabs a[href*=returns]");
    await page.getByText(item).waitFor();
    assert.match(await page.innerText("#rr-list"), /12\.34/);
    const other = await c.newPage();
    await other.goto(origin + "/app?view=returns");
    await other.getByText(item).waitFor();
    await page.tap("form[action^='/auth/logout'] button");
    await page.waitForSelector("form[action^='/auth/apple/start']");
    await other.waitForSelector("#radar:has-text('Account changed')", {
      timeout: 4000,
    });
    await other.close();
    await page.goBack();
    await page.waitForSelector("form[action^='/auth/apple/start']");
    assert.equal(await page.locator("#radar").count(), 0);
    assert.equal((await localKeys()).length, id === "apple" ? 2 : 1);
    await page.close();
    await c.unrouteAll({ behavior: "wait" });
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      id,
      "mobile sign-in, D1 link, pantry, assigned list, family purchases, competitor match, rejected request, private offers, reviewed sharing, private orders, cross-tab logout and back navigation",
    );
  }
  await c.close();
} catch (e) {
  console.error(errors);
  throw e;
} finally {
  await browser?.close();
  await mf.dispose();
}
