// Runs a page's inline <script> against a tiny fake DOM. Enough to check that
// the script parses under the page's CSP nonce and wires the copy flow.
export function scripts(html: string) {
  return [...html.matchAll(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/g)];
}

export function cspIssues(html: string, csp: string) {
  const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
  const issues: string[] = [];
  if (!nonce || !csp.includes(`style-src 'nonce-${nonce}'`))
    issues.push("csp nonce");
  for (const [tag] of html.matchAll(/<(script|style)\b[^>]*>/g))
    if (!tag.includes(`nonce="${nonce}"`)) issues.push(tag);
  if (/\son[a-z]+=/i.test(html)) issues.push("inline handler");
  if (/\sstyle=/i.test(html)) issues.push("inline style");
  if (/<(link|img|iframe|form)\b/i.test(html)) issues.push("external");
  return issues;
}

export function run(
  html: string,
  opts: {
    origin: string;
    hash: string;
    fetch?: (url: string, init: any) => Promise<Response>;
    clipboard?: boolean;
  },
) {
  const nodes = new Map<string, any>();
  const node = (id: string) => {
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        textContent: "",
        value: "",
        hidden: /id="[^"]+"[^>]*\shidden/.test(
          html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0] ?? "",
        ),
        dataset: {},
        selected: false,
        focus() {},
        select() {
          this.selected = true;
        },
        setSelectionRange() {},
      });
    return nodes.get(id);
  };
  const copied: string[] = [];
  const env = {
    document: {
      getElementById: node,
      querySelector: () => ({}),
      querySelectorAll: () => [],
    },
    window: { addEventListener() {} },
    location: {
      hash: "#" + opts.hash,
      origin: opts.origin,
      pathname: "/",
      reload() {},
    },
    history: { replaceState() {} },
    fetch: opts.fetch ?? (async () => new Response(null, { status: 500 })),
    navigator: {
      clipboard: {
        writeText: async (v: string) => {
          if (opts.clipboard === false) throw Error("denied");
          copied.push(v);
        },
      },
    },
    setTimeout: () => 0,
    clearTimeout() {},
  };
  const [[, , body]] = scripts(html);
  new Function(...Object.keys(env), body)(...Object.values(env));
  return { el: node, copied };
}
