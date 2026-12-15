import languages from "./languages.json";

export const eventOrigin = "https://butler.vvtao.app";
export const gone = () =>
  new Response(null, { status: 410, headers: { "cache-control": "no-store" } });

// Forward a language choice only. An explicit fragment prevents clients from
// carrying any former capability URL fragment into the new site.
export default {
  fetch(req: Request) {
    const { pathname, searchParams } = new URL(req.url);
    if (!["GET", "HEAD"].includes(req.method)) return gone();
    if (
      !/^\/(?:index\.html|(?:try|shopping|return-radar)(?:\/[a-z]{2})?\/?)?$/.test(
        pathname,
      )
    )
      return gone();
    const target = new URL(eventOrigin);
    const lang =
      searchParams.get("lang") ?? pathname.match(/\/([a-z]{2})\/?$/)?.[1];
    if (lang && Object.hasOwn(languages, lang))
      target.searchParams.set("lang", lang);
    target.hash = "start";
    return new Response(null, {
      status: 302,
      headers: {
        location: target.href,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    });
  },
} satisfies ExportedHandler;
