import { PreviewGuard } from "../src/preview-guard";

export const TEST_PREVIEW_KEY = "test-only-preview-key-".padEnd(48, "x");

// A Durable Object namespace whose one object runs the real PreviewGuard
// class over an in-memory store.
export function fakeGuardNamespace() {
  const store = new Map<string, unknown>();
  const guard = new PreviewGuard(
    {
      storage: {
        get: async (k: string) => structuredClone(store.get(k)),
        put: async (k: string, v: unknown) => {
          store.set(k, structuredClone(v));
        },
      },
    } as any,
    {},
  );
  return {
    idFromName: () => "preview",
    get: () => ({
      fetch: (url: string, init: RequestInit) => guard.fetch(new Request(url, init)),
    }),
  } as unknown as DurableObjectNamespace;
}

export interface PreviewReply {
  ok?: boolean;
  error?: string;
  simulated?: boolean;
  reply: string;
  understood: boolean;
  home: string;
  list: string;
  token: string;
}

type Send = (path: string, body?: string) => Promise<Response>;

// Talks to the preview the way the page does: get a token, then send each
// message with the latest token.
export async function previewSession(send: Send, lang = "zh") {
  let token = ((await (await send("/api/brain")).json()) as { token: string }).token;
  return async (message: string) => {
    const res = await send("/api/brain", JSON.stringify({ message, token, lang }));
    const data = (await res.json()) as PreviewReply;
    if (data.token) token = data.token;
    return Object.assign(data, { status: res.status });
  };
}

export async function previewSay(send: Send, messages: string[], lang = "zh") {
  const say = await previewSession(send, lang);
  let last: PreviewReply & { status: number } = undefined as never;
  for (const m of messages) last = await say(m);
  return last;
}
