import { it, expect } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { inboundVote } from "../src/export-polls";

// Runs offerPoll inside real workerd (same compatibility date as production),
// so fetch init options Node accepts but workerd rejects are caught here.
async function runInWorkerd(
  linq: (path: string, body: any) => Response,
  event: unknown = {
    data: { service: "iMessage", chat: { id: "chat-1", is_group: false } },
  },
) {
  const calls: { path: string; body: any }[] = [];
  const bundle = await build({
    stdin: {
      resolveDir: "src",
      sourcefile: "entry.ts",
      loader: "ts",
      contents: `
        import { offerPoll } from "./export-polls";
        export default {
          async fetch(req: Request, env: any) {
            const updates: unknown[][] = [];
            const warnings: unknown[][] = [];
            const warn = console.warn;
            console.warn = (...a: unknown[]) => { warnings.push(a); };
            const db: any = {
              env: { LINQ_API_KEY: "fictional", LINQ_EXPORT_POLLS: "true" },
              now: 1,
              stmt: () => ({ first: async () => ({ 1: 1 }) }),
              run: async (...a: unknown[]) => { updates.push(a); return 1; },
            };
            const m = { handle: "+15550000001", chat_id: "chat-1" };
            const menu = {
              id: "menu-1",
              options: [
                { number: 1, label: "Full list", action: "category" },
                { number: 2, label: "Pick a store", action: "stores" },
              ],
            };
            try {
              await offerPoll(db, m as any, menu as any, await req.json());
            } finally {
              console.warn = warn;
            }
            return Response.json({ updates, warnings });
          },
        };`,
    },
    bundle: true,
    format: "esm",
    write: false,
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "polls",
          modules: true,
          script: bundle.outputFiles[0].text,
          compatibilityDate: "2026-12-01",
          outboundService: async (req: Request) => {
            const path = new URL(req.url).pathname.replace(
              "/api/partner/v3/",
              "",
            );
            const body = await req.json();
            calls.push({ path, body });
            return linq(path, body);
          },
        } as any,
      ],
    }),
  );
  try {
    const res = await mf.dispatchFetch("http://local/", {
      method: "POST",
      body: JSON.stringify(event),
    });
    return { calls, ...((await res.json()) as any) };
  } finally {
    await mf.dispose();
  }
}

const capable = () =>
  Response.json({ address: "+15550000001", available: true });
// Shape and status taken from Linq's documented 200 example for
// POST /v3/chats/{chatId}/polls (PollEnvelope).
const envelope = (body: any, status = 200) =>
  Response.json(
    {
      chat_id: "chat-1",
      created_at: "2026-12-13T00:00:00Z",
      message_id: "poll-msg",
      poll: {
        options: body.poll.options.map((o: any, i: number) => ({
          option_id: "opt-" + i,
          text: o.text,
          can_be_edited: true,
          voters: [],
        })),
        total_voters: 0,
      },
      reactions: [],
    },
    { status },
  );

it("creates and records an iMessage poll on Linq's documented 200 response inside workerd", async () => {
  const { calls, updates, warnings } = await runInWorkerd((path, body) =>
    path === "capability/check_imessage" ? capable() : envelope(body),
  );
  expect(warnings).toEqual([]);
  expect(calls.map((c) => c.path)).toEqual([
    "capability/check_imessage",
    "chats/chat-1/polls",
  ]);
  expect(calls[0].body).toEqual({ address: "+15550000001" });
  expect(calls[1].body).toEqual({
    poll: {
      idempotency_key: "menu-1",
      options: [{ text: "1. Full list" }, { text: "2. Pick a store" }],
    },
  });
  expect(updates).toEqual([
    [
      "UPDATE shopping_choices SET poll_id=?,option_ids=? WHERE id=?",
      "poll-msg",
      JSON.stringify(["opt-0", "opt-1"]),
      "menu-1",
    ],
  ]);
}, 30000);

it("still accepts a 202 but ignores redirects and errors without recording a poll", async () => {
  const accepted = await runInWorkerd((path, body) =>
    path === "capability/check_imessage" ? capable() : envelope(body, 202),
  );
  expect(accepted.updates).toHaveLength(1);
  for (const status of [302, 403]) {
    const r = await runInWorkerd((path) =>
      path === "capability/check_imessage"
        ? capable()
        : new Response(null, {
            status,
            headers: { location: "https://elsewhere.invalid/" },
          }),
    );
    expect(r.calls).toHaveLength(2);
    expect(r.updates).toEqual([]);
  }
}, 60000);

it("offers the poll for Linq's 2025-01-01 message.received shape (data.is_group, no data.chat)", async () => {
  const r = await runInWorkerd(
    (path, body) =>
      path === "capability/check_imessage" ? capable() : envelope(body),
    { data: { service: "iMessage", chat_id: "chat-1", is_group: false } },
  );
  expect(r.calls.map((c: any) => c.path)).toEqual([
    "capability/check_imessage",
    "chats/chat-1/polls",
  ]);
  expect(r.updates).toHaveLength(1);
}, 30000);

it("skips the poll for SMS or group chats before any Linq call", async () => {
  for (const data of [
    { service: "SMS", chat: { id: "chat-1", is_group: false } },
    { service: "iMessage", chat: { id: "chat-1", is_group: true } },
    { service: "iMessage", chat_id: "chat-1", is_group: true },
    { service: "iMessage", chat_id: "chat-1" },
  ]) {
    const r = await runInWorkerd(() => capable(), { data });
    expect(r.calls).toEqual([]);
  }
}, 60000);

it("parses Linq's documented 2026-02-03 poll.vote.added payload", () => {
  // Verbatim structure of the docs example (webhooks/events, poll.vote.added).
  const e: any = {
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: "poll.vote.added",
    event_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    created_at: "2026-07-08T17:38:00.000Z",
    trace_id: "abc123def456",
    partner_id: "your-partner-id",
    data: {
      message_id: "550e8400-e29b-41d4-a716-446655440001",
      direction: "inbound",
      chat: {
        id: "550e8400-e29b-41d4-a716-446655440000",
        is_group: false,
        owner_handle: null,
      },
      sender_handle: {
        id: "550e8400-e29b-41d4-a716-446655440011",
        handle: "+14155559876",
        is_me: false,
        service: "iMessage",
        status: "active",
        joined_at: "2026-07-01T17:30:00.000Z",
        left_at: null,
      },
      option_id: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
      service: "iMessage",
    },
  };
  expect(inboundVote(e)).toEqual({
    handle: "+14155559876",
    chat: "550e8400-e29b-41d4-a716-446655440000",
    poll: "550e8400-e29b-41d4-a716-446655440001",
    option: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
  });
  expect(
    inboundVote({ ...e, event_type: "poll.vote.removed" }),
  ).toBeUndefined();
});
