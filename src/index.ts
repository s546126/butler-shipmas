import { webEnabled, webRequest } from "./web-login";
import { storesRequest } from "./favorite-stores";
import { arrival } from "./arrival";
import { exportPage } from "./export-page";
import examples from "../tests/utterances.json";
import { resolveIntent, type Attempt, type Tier } from "./parser";
import { AG_MODELS } from "./understand";
import languages from "./languages.json";
import { Store, type Env } from "./core";
import { handle, tick, type EventData } from "./service";
export async function verify(
  headers: Headers,
  body: ArrayBuffer,
  secret?: string,
) {
  const id = headers.get("webhook-id"),
    ts = headers.get("webhook-timestamp"),
    sig = headers.get("webhook-signature");
  if (
    !secret ||
    !id ||
    !ts ||
    !sig ||
    !/^\d+$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 300
  )
    return false;
  const decode = (s: string) =>
    Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      decode(secret.replace(/^whsec_/, "")),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const prefix = new TextEncoder().encode(id + "." + ts + ".");
    const signed = new Uint8Array(prefix.length + body.byteLength);
    signed.set(prefix);
    signed.set(new Uint8Array(body), prefix.length);
    for (const part of sig.split(/\s+/))
      if (
        /^v1,[a-z0-9+/]{43}=$/i.test(part) &&
        part.startsWith("v1,") &&
        (await crypto.subtle.verify("HMAC", key, decode(part.slice(3)), signed))
      )
        return true;
  } catch {}
  return false;
}
export function language(header: string) {
  const options = header
    .toLowerCase()
    .split(",")
    .map((s) => {
      const [tag, q] = s.trim().split(/\s*;\s*q=/);
      return { tag, q: Number(q ?? 1) };
    })
    .filter((o) => o.q > 0 && o.q <= 1)
    .sort((a, b) => b.q - a.q);
  const lang = options[0]?.tag.split("-")[0] ?? "en";
  return Object.hasOwn(languages, lang) ? lang : "en";
}
export default {
  async fetch(
    req: Request,
    env: Env,
    ctx: Pick<ExecutionContext, "waitUntil">,
  ) {
    const url = new URL(req.url),
      path = url.pathname,
      mock = env.MOCK === "true" && !env.LINQ_API_KEY;
    const runtime = { "x-butler-runtime": "worker" };
    const error = (status: number) =>
      Response.json({ ok: false }, { status, headers: runtime });
    if (path === "/app" || path.startsWith("/auth/")) {
      const requested = url.searchParams.get("lang");
      return webRequest(
        req,
        new Store(env),
        requested
          ? requested === "zh"
          : language(req.headers.get("accept-language") ?? "") === "zh",
      );
    }
    if (
      path === "/stores" ||
      path === "/stores/arrive" ||
      path === "/stores/leave"
    )
      return storesRequest(
        req,
        new Store(env),
        language(req.headers.get("accept-language") ?? "") === "zh",
      );
    if (path === "/arrive" || path === "/arrive/setup")
      return arrival(
        req,
        new Store(env),
        path === "/arrive/setup",
        language(req.headers.get("accept-language") ?? "") === "zh",
      );
    if (path === "/export")
      return exportPage(
        req,
        new Store(env),
        language(req.headers.get("accept-language") ?? "") === "zh",
      );
    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/healthz")
        return Response.json({ ok: true, mock }, { headers: runtime });
      if (path === "/mock" && mock)
        return env.ASSETS.fetch(new URL("/mock.html", url));
      if (path !== "/" && path !== "/index.html") return error(404);
      const override = url.searchParams.get("lang");
      const l =
        override && Object.hasOwn(languages, override)
          ? override
          : language(req.headers.get("accept-language") ?? "");
      const asset = await env.ASSETS.fetch(new URL("/" + l + ".html", url));
      const page = new Response(req.method === "HEAD" ? null : asset.body, {
        status: asset.status,
        headers: {
          ...runtime,
          "content-type": "text/html; charset=utf-8",
          "content-language": l,
          vary: "Accept-Language",
          "cache-control": "private, no-cache",
        },
      });
      if (
        req.method === "GET" &&
        webEnabled(env) &&
        url.origin === env.WEB_ORIGIN
      ) {
        return new HTMLRewriter()
          .on("nav .badge", {
            element(el) {
              el.after(
                `<a href="/app?lang=${l === "zh" ? "zh" : "en"}">${l === "zh" ? "登录" : "Sign in"}</a>`,
                { html: true },
              );
            },
          })
          .transform(page);
      }
      return page;
    }
    if (req.method !== "POST") return error(405);
    const db = new Store(env);
    if (path === "/mock/message" && mock) {
      const { from, text } = await req.json<{ from: string; text: string }>();
      return Response.json({
        replies: await handle(db, {
          event_type: "message.received",
          data: {
            from: from || "test",
            chat_id: "mock",
            message: { parts: [{ type: "text", value: text }] },
          },
        }),
      });
    }
    if (path !== "/webhook") return error(404);
    const body = await req.arrayBuffer();
    if (!(await verify(req.headers, body, env.LINQ_WEBHOOK_SECRET)))
      return error(401);
    let e: EventData;
    try {
      e = JSON.parse(new TextDecoder().decode(body));
      if (!e || typeof e !== "object") return error(400);
    } catch {
      return error(400);
    }
    // Signed diagnostics only: fixed synthetic input, no storage or delivery.
    if (e.event_type === "butler.evaluate") {
      const { sample } = e as { sample?: number };
      if (
        typeof sample !== "number" ||
        !Number.isInteger(sample) ||
        !examples[sample]
      )
        return error(400);
      const trace: Attempt[] = [];
      const { parsed, source } = await resolveIntent(
        examples[sample].text,
        env,
        undefined,
        trace,
      );
      return Response.json(
        { sample, source, trace, intent: parsed.intent, language: parsed.lang },
        { headers: runtime },
      );
    }
    if (e.event_type === "butler.probe") {
      const tier = (e as { tier?: Tier | "auto" }).tier;
      if (
        !tier ||
        !["nebius", ...AG_MODELS, "workers", "rules", "auto"].includes(tier)
      )
        return error(400);
      const { parsed, source, reason } = await resolveIntent(
        "酸菜包一包",
        env,
        tier === "auto" ? undefined : tier,
      );
      const item = parsed.items[0];
      return Response.json(
        {
          source,
          reason,
          ok:
            (tier === "auto" || source === tier) &&
            parsed.intent === "bought" &&
            item?.name === "酸菜包" &&
            item.qty === 1 &&
            item.unit === "pack",
        },
        { headers: runtime },
      );
    }
    if (
      !mock &&
      !env.LINQ_API_KEY &&
      (e.event_type === "message.received" ||
        e.event_type === "poll.vote.added")
    )
      return error(503);
    const task = handle(db, e, e.event_id || req.headers.get("webhook-id")!);
    if (mock) return Response.json({ ok: true, replies: await task });
    ctx.waitUntil(task);
    return Response.json({ ok: true }, { headers: runtime });
  },
  async scheduled(_event: ScheduledController, env: Env) {
    if (env.CRON_ENABLED === "true" && env.LINQ_API_KEY)
      await tick(new Store(env));
  },
} satisfies ExportedHandler<Env>;
