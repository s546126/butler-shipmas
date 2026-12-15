import { applePage } from "./apple-page";
import { contactPath, shortcutPath } from "./event-files";
import redirect, { eventOrigin, gone } from "./event-redirect";
import sandbox, { type Settings } from "./sandbox";

export { PreviewGuard } from "./preview-guard";

type EventEnv = Omit<Settings, "LINQ_API_KEY" | "LINQ_WEBHOOK_SECRET"> & {
  SANDBOX_LINQ_API_KEY?: string;
  SANDBOX_LINQ_WEBHOOK_SECRET?: string;
};

export default {
  async fetch(request: Request, env: EventEnv) {
    const url = new URL(request.url);
    if (url.origin !== eventOrigin) return redirect.fetch(request);
    const apple = applePage(request);
    if (apple) return apple;
    if (
      [
        "/sandbox.js",
        "/checklist.js",
        "/manifest.webmanifest",
        "/icon192.png",
        "/icon512.png",
      ].includes(url.pathname) &&
      ["GET", "HEAD"].includes(request.method)
    )
      return env.ASSETS.fetch(request);
    if (url.pathname === "/webhook") return gone();
    if (url.pathname === "/linq/event/webhook" && request.method === "POST") {
      url.pathname = "/webhook";
      request = new Request(url, request);
    } else if (
      ![
        "/",
        "/api/health",
        "/api/turns",
        "/api/brain",
        "/api/arrive",
        "/checklist",
        contactPath,
      ].includes(url.pathname) &&
      !shortcutPath.test(url.pathname) &&
      !/^\/a\/[0-9A-Za-z]{10,16}(?:\/(?:arrive|test))?\/?$/.test(url.pathname)
    ) {
      return redirect.fetch(request);
    }
    // Only the event's provider credentials may enter this code path. A
    // retained old secret cannot activate messaging or verify signatures.
    return sandbox.fetch(request, {
      ASSETS: env.ASSETS,
      SANDBOX_ENABLED: env.SANDBOX_ENABLED,
      SANDBOX_LINE: env.SANDBOX_LINE,
      SANDBOX_MEMBER_KEY: env.SANDBOX_MEMBER_KEY,
      LINQ_API_KEY: env.SANDBOX_LINQ_API_KEY,
      LINQ_WEBHOOK_SECRET: env.SANDBOX_LINQ_WEBHOOK_SECRET,
      HYPERDRIVE: env.HYPERDRIVE,
      MS_INGEST_KEY: env.MS_INGEST_KEY,
      AI: env.AI,
      AG_API_KEY: env.AG_API_KEY,
      AG_BASE_URL: env.AG_BASE_URL,
      NEBIUS_API_KEY: env.NEBIUS_API_KEY,
      PREVIEW_TOKEN_KEY: env.PREVIEW_TOKEN_KEY,
      PREVIEW_GUARD: env.PREVIEW_GUARD,
      PREVIEW_LLM_DAILY: env.PREVIEW_LLM_DAILY,
    });
  },
} satisfies ExportedHandler<EventEnv>;
