import { applePage } from "./apple-page";
import { contactPath, shortcutPath } from "./event-files";
import redirect, { eventOrigin, gone } from "./event-redirect";
import sandbox from "./sandbox";
import { eventSettings, type EventEnv } from "./event-settings";

export { EventGuard as PreviewGuard } from "./event-guard";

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
      !/^\/a\/[0-9A-Za-z]{10,16}(?:\/(?:arrive|test))?\/?$/.test(url.pathname) &&
      !/^\/signer\/jobs(?:\/[0-9A-Za-z]{16}(?:\/fail)?)?$/.test(url.pathname) &&
      !/^\/s\/[0-9A-Za-z]{24}\.shortcut$/.test(url.pathname)
    ) {
      return redirect.fetch(request);
    }
    // Only the event's provider credentials may enter this code path. A
    // retained old secret cannot activate messaging or verify signatures.
    return sandbox.fetch(request, eventSettings(env));
  },
} satisfies ExportedHandler<EventEnv>;
