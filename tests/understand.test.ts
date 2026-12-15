import { it, expect, vi, afterEach } from "vitest";
import { interpret, parse } from "../src/parser";
import { fixture, local } from "./setup";
import cases from "./utterances.json";
afterEach(() => vi.restoreAllMocks());
const response = (o: unknown) => ({
  choices: [{ message: { content: JSON.stringify(o) } }],
});
it.each(cases)("$text → $expected", async ({ text, expected, mock }) => {
  const run = vi.fn().mockResolvedValue(response(mock));
  const p = await interpret(text, { AI: { run } } as any);
  expect(p.intent).toBe(expected);
  expect(p.lang).toBe(mock.language);
  if (
    mock.items.length &&
    ["bought", "used", "need", "out", "have", "unneed"].includes(expected)
  ) {
    expect(p.items[0].name).toBe(mock.items[0].name);
    if (mock.items[0].qty)
      expect(p.items[0].qty).toBe(
        mock.items[0].qty * (mock.items[0].unit === "dozen" ? 12 : 1),
      );
  }
});
it("prefers AI over an over-broad action and keeps purchase unit", async () => {
  const { env, say, first, rows } = fixture();
  const run = vi
    .fn()
    .mockResolvedValueOnce(response(cases[0].mock))
    .mockResolvedValueOnce(
      response({ intent: "query_shopping", language: "zh", items: [] }),
    );
  env.AI = { run };
  expect(await say("酸菜包一包")).toContain("酸菜包 +1包");
  expect(first("items")).toMatchObject({
    name: "酸菜包",
    qty: 1,
    unit: "pack",
  });
  expect(await say("还有啥得添置的")).toContain("空");
  expect(run).toHaveBeenCalledTimes(2);
  run.mockResolvedValue(
    response({
      intent: "add_shopping",
      language: "zh",
      items: [{ name: "哪些" }],
    }),
  );
  for (const q of [
    "哪些要买",
    "还缺什么",
    "要买什么",
    "what do I need",
    "家里还有什么",
  ])
    await say(q);
  expect(run).toHaveBeenCalledTimes(6);
  expect(rows("SELECT * FROM shopping")).toHaveLength(0);
});
it.each([
  "要买哪些？",
  "什么要买",
  "买了啥",
  "需要多少",
  "哪些",
  "多久",
  "哪几个",
  "which",
  "what",
  "how many",
  "do we need milk?",
  "买牛奶吗",
  "coffee?",
  "可能需要牛奶",
  "it",
  "这个",
])("refuses to store %s", async (text) => {
  const { env, say, rows } = fixture();
  env.AI = {
    run: vi.fn().mockResolvedValue(
      response({
        intent: "add_shopping",
        language: "zh",
        items: [{ name: text, qty: null, unit: null }],
      }),
    ),
  };
  await say(text);
  expect(rows("SELECT * FROM shopping")).toHaveLength(0);
  expect(rows("SELECT * FROM items")).toHaveLength(0);
});
it.each(["429 free quota exceeded", "network unavailable", "timeout"])(
  "falls back safely on %s",
  async (reason) => {
    const { env, say, first } = fixture();
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    env.AI = { run: vi.fn().mockRejectedValue(new Error(reason)) };
    expect(await say("酸菜包一包")).toContain("酸菜包 +1包");
    expect(first("items").qty).toBe(1);
    expect(await say("哪些要买")).toContain("空");
    expect(await say("这个要买")).toContain("？");
    expect(first("shopping")).toBeUndefined();
    expect(log.mock.calls[0]).toEqual([
      "butler.ai_fallback",
      reason.includes("quota")
        ? "quota_or_rate_limit"
        : reason === "timeout"
          ? "timeout"
          : "invalid_or_unavailable",
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("酸菜包");
  },
);
it("cannot invent changes, quantities or destructive commands", async () => {
  const { env, say, first } = fixture();
  for (const p of [
    { intent: "clear_list" },
    { intent: "add_stock", items: [{ name: "牛奶", qty: 2 }] },
    { intent: "add_shopping", items: [{ name: "咖啡" }] },
    { intent: "add_shopping", items: [{ name: "牛奶", qty: -4 }] },
    { intent: "clarify" },
  ]) {
    env.AI = { run: async () => response(p) };
    await say("牛奶的事");
    expect(first("items")).toBeUndefined();
    expect(first("shopping")).toBeUndefined();
  }
});
it("uses a validated schedule from a colloquial request", async () => {
  const { env, say, first } = fixture();
  env.AI = {
    run: async () =>
      response({
        intent: "reminder_create",
        language: "zh",
        title: "去拿快递",
        time: "tomorrow at 3pm",
      }),
  };
  await say("明天午后三时叫我去拿快递");
  expect(first("chores")).toMatchObject({
    title: "去拿快递",
    next_due: local("2026-12-13 15:00"),
  });
});
it("uses rule safety without a model", () => {
  for (const q of ["哪些要买", "要买什么", "还缺什么", "what do I need"])
    expect(parse(q).intent).toBe("shopping");
  for (const q of [
    "要买哪些？",
    "what",
    "need which",
    "买了多少",
    "还有什么要买",
    "用了几盒牛奶",
  ])
    expect(parse(q).items).toEqual([]);
});
it("does not send or undo STOP received during inference", async () => {
  const { env, say, first, sent } = fixture();
  let finish!: (value: unknown) => void;
  let start!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  env.AI = {
    run: () =>
      new Promise((resolve) => {
        finish = resolve;
        start();
      }),
  };
  const pending = say("can you help me with my kitchen");
  await started;
  await say("STOP");
  finish(response({ intent: "help", language: "en" }));
  expect(await pending).toBeUndefined();
  expect(first("members").opted_out).toBe(1);
  expect(sent()[0].status).toBe("suppressed_opted_out");
});
it("rejects model edits with a bad name, even when the inbound is a statement", async () => {
  const { env, say, first } = fixture();
  env.AI = {
    run: async () =>
      response({
        intent: "add_shopping",
        language: "en",
        items: [{ name: "which", qty: null }],
      }),
  };
  expect(await say("need which")).toContain("help");
  expect(first("shopping")).toBeUndefined();
});
it.each([
  ["刚从超市拎回来两盒牛奶", "bought"],
  ["买了什么？", "unknown"],
  ["Give me a different dinner idea", "swap"],
  ["¿Qué tenemos para cenar?", "recipe"],
  ["ماذا نحتاج أن نشتري؟", "shopping"],
  ["Que faut-il encore acheter ?", "shopping"],
  ["Was müssen wir noch einkaufen?", "shopping"],
])("understands %s when offline", (text, expected) => {
  const p = parse(text);
  expect(p.intent).toBe(expected);
  if (expected === "bought")
    expect(p.items[0]).toMatchObject({ name: "牛奶", qty: 2 });
});
it("asks before changing a clearly stated quantity", async () => {
  const p = await interpret("酸菜包一包", {
    AI: {
      run: async () =>
        response({
          intent: "add_stock",
          language: "zh",
          items: [{ name: "酸菜包", qty: 9, unit: "包" }],
        }),
    },
  } as any);
  expect(p.intent).toBe("unknown");
});
it("uses Nebius before Workers AI and sends only text, no chat identifiers", async () => {
  const run = vi.fn();
  const post = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json(response(cases[0].mock)));
  const env = { NEBIUS_API_KEY: "fixture", AI: { run } } as any;
  expect((await interpret("酸菜包一包", env)).items[0]).toMatchObject({
    name: "酸菜包",
    qty: 1,
  });
  expect(run).not.toHaveBeenCalled();
  expect(post.mock.calls[0][0]).toBe(
    "https://api.tokenfactory.nebius.com/v1/chat/completions",
  );
  const options = post.mock.calls[0][1]!;
  expect(options.redirect).toBe("manual");
  expect(JSON.parse(String(options.body))).toMatchObject({
    model: "Qwen/Qwen3-235B-A22B",
    response_format: { type: "json_object" },
  });
  expect(String(options.body)).not.toContain("fixture");
  expect((await interpret("家里还有什么", env)).intent).toBe("inventory");
  expect(post).toHaveBeenCalledTimes(1);
});
it.each([402, 429, 503, "timeout", "invalid"])(
  "falls through Nebius %s to Workers AI, then safe rules",
  async (reason) => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const post = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (reason === "timeout") throw Error("timeout");
      if (reason === "invalid")
        return Response.json(response({ intent: "not_an_intent" }));
      return new Response("private provider response", {
        status: Number(reason),
      });
    });
    const run = vi
      .fn()
      .mockResolvedValueOnce(
        response({ intent: "query_shopping", language: "zh", items: [] }),
      )
      .mockRejectedValue(new Error("429 quota"));
    const env = { NEBIUS_API_KEY: "fixture", AI: { run } } as any;
    expect((await interpret("还有啥得添置的", env)).intent).toBe("shopping");
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(
      run.mock.invocationCallOrder[0],
    );
    expect((await interpret("酸菜包一包", env)).items[0]).toMatchObject({
      name: "酸菜包",
      qty: 1,
    });
    expect(log.mock.calls.map((c) => c[0])).toEqual([
      "butler.nebius_fallback",
      "butler.nebius_fallback",
      "butler.ai_fallback",
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /fixture|酸菜包|private provider response/,
    );
  },
);
it("does not let a second model override a request for clarification", async () => {
  const run = vi.fn();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(response({ intent: "clarify", language: "zh", items: [] })),
  );
  expect(
    (
      await interpret("这个要买", {
        NEBIUS_API_KEY: "fixture",
        AI: { run },
      } as any)
    ).intent,
  ).toBe("unknown");
  expect(run).not.toHaveBeenCalled();
});
it.each([0, 1, 2, 3, 4])(
  "stops at first available model (failures: %i)",
  async (failures) => {
    const order: string[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = {
      NEBIUS_API_KEY: "first",
      AG_API_KEY: "second",
      AG_BASE_URL: "https://ag.taild0f3e.ts.net",
      AI: {
        run: async () => {
          order.push("workers");
          if (order.length <= failures) throw Error("timeout");
          return response(cases[0].mock);
        },
      },
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const model = JSON.parse(String(init?.body)).model;
      order.push(model);
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer " + (String(url).includes("nebius.com") ? "first" : "second"),
      );
      if (order.length <= failures) return new Response("", { status: 429 });
      return Response.json(response(cases[0].mock));
    });
    const p = await interpret("酸菜包一包", env as any);
    expect(p.items[0]).toMatchObject({ name: "酸菜包", qty: 1 });
    expect(order).toEqual(
      [
        "Qwen/Qwen3-235B-A22B",
        "claude-haiku-5-5",
        "gemini-4-hydrogen-low",
        "workers",
      ].slice(0, failures + 1),
    );
  },
);
for (const c of cases) {
  const context = c.conversation;
  if (!context) continue;
  it(
    "replays " + context.before + " → " + c.text + " without writing items",
    async () => {
      const { env, say, rows } = fixture();
      env.AI = {
        run: vi
          .fn()
          .mockResolvedValueOnce(
            response(cases.find((x) => x.text === context.before)!.mock),
          )
          .mockResolvedValueOnce(response(c.mock)),
      };
      await say(context.before);
      const state = () =>
        ["items", "shopping", "inv_log"].map((t) => rows("SELECT * FROM " + t));
      const before = state();
      const answer = await say(c.text);
      expect(state()).toEqual(before);
      for (const part of context.replyIncludes) expect(answer).toContain(part);
      expect(answer).not.toMatch(/[a-z]|两天|🎉/i);
    },
  );
}
