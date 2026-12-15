// A single Durable Object serialises every preview request, so a nonce can
// be spent only once, rate limits are exact and the daily model budget
// cannot be overrun by concurrent requests. Durable Objects process one
// event at a time and the storage calls below happen in that one event.

export const LIMITS = {
  perSessionPerMinute: 15,
  perIpPerMinute: 40,
  maxNonces: 20000,
  sessionTtlMs: 60 * 60 * 1000,
  maxTurns: 12,
  tierCooldownMs: 10 * 60 * 1000,
};

export interface Turn {
  m: string;
  // The model's reading of a message the rules could not understand, kept so
  // the session replays without calling a model again.
  p?: unknown;
}

export interface GuardState {
  nonces: Record<string, number>;
  hits: Record<string, number[]>;
  llm: { day: string; n: number };
  sessions: Record<string, { turns: Turn[]; at: number }>;
  // Model tiers that timed out or were unreachable, skipped until the time.
  down?: Record<string, number>;
}

export const emptyState = (): GuardState => ({
  nonces: {},
  hits: {},
  llm: { day: "", n: 0 },
  sessions: {},
});

export type GuardRequest =
  | { op: "admit"; nonce: string; exp: number; sid: string; ip: string; now: number }
  | { op: "save"; sid: string; turns: Turn[]; now: number }
  | { op: "llm"; now: number; cap: number }
  | { op: "report"; tiers: string[]; now: number };

export type GuardReply =
  | { ok: true; turns?: Turn[]; skip?: string[] }
  | { ok: false; reason: "replay" | "rate" | "busy" | "budget" | "bad" };

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

function prune(s: GuardState, now: number) {
  for (const [n, exp] of Object.entries(s.nonces))
    if (exp <= now) delete s.nonces[n];
  for (const [k, list] of Object.entries(s.hits)) {
    const recent = list.filter((t) => t > now - 60_000);
    if (recent.length) s.hits[k] = recent;
    else delete s.hits[k];
  }
  for (const [sid, v] of Object.entries(s.sessions))
    if (v.at <= now - LIMITS.sessionTtlMs) delete s.sessions[sid];
}

export function step(s: GuardState, r: GuardRequest): GuardReply {
  if (r.op === "report") {
    s.down ??= {};
    for (const tier of r.tiers.slice(0, 4)) s.down[tier] = r.now + LIMITS.tierCooldownMs;
    return { ok: true };
  }
  if (r.op === "llm") {
    const day = utcDay(r.now);
    if (s.llm.day !== day) s.llm = { day, n: 0 };
    if (s.llm.n >= r.cap) return { ok: false, reason: "budget" };
    s.llm.n += 1;
    const skip = Object.entries(s.down ?? {})
      .filter(([, until]) => until > r.now)
      .map(([tier]) => tier);
    return { ok: true, skip };
  }
  prune(s, r.now);
  if (r.op === "save") {
    s.sessions[r.sid] = { turns: r.turns.slice(-LIMITS.maxTurns), at: r.now };
    return { ok: true };
  }
  if (r.op !== "admit" || !r.nonce || !r.sid) return { ok: false, reason: "bad" };
  if (Object.hasOwn(s.nonces, r.nonce)) return { ok: false, reason: "replay" };
  if (Object.keys(s.nonces).length >= LIMITS.maxNonces)
    return { ok: false, reason: "busy" };
  const sidKey = "s:" + r.sid,
    ipKey = "i:" + r.ip;
  if (
    (s.hits[sidKey]?.length ?? 0) >= LIMITS.perSessionPerMinute ||
    (s.hits[ipKey]?.length ?? 0) >= LIMITS.perIpPerMinute
  )
    return { ok: false, reason: "rate" };
  // Spend the nonce before anything else can happen with it.
  s.nonces[r.nonce] = r.exp;
  (s.hits[sidKey] ??= []).push(r.now);
  (s.hits[ipKey] ??= []).push(r.now);
  return { ok: true, turns: s.sessions[r.sid]?.turns ?? [] };
}

export interface GuardClient {
  call(r: GuardRequest): Promise<GuardReply>;
}

// In-memory guard for tests and local previews.
export function memoryGuard(): GuardClient & { state: GuardState } {
  const state = emptyState();
  return { state, call: async (r) => step(state, r) };
}

export function durableGuard(ns: DurableObjectNamespace): GuardClient {
  const stub = ns.get(ns.idFromName("preview"));
  return {
    async call(r) {
      const res = await stub.fetch("https://guard/", {
        method: "POST",
        body: JSON.stringify(r),
      });
      return res.json();
    },
  };
}

type Storage = Pick<DurableObjectStorage, "get" | "put">;

export class PreviewGuard {
  constructor(
    private readonly ctx: { storage: Storage },
    _env: unknown,
  ) {}
  async fetch(req: Request) {
    let r: GuardRequest;
    try {
      r = await req.json();
    } catch {
      return Response.json({ ok: false, reason: "bad" });
    }
    const state = (await this.ctx.storage.get<GuardState>("state")) ?? emptyState();
    const reply = step(state, r);
    await this.ctx.storage.put("state", state);
    return Response.json(reply);
  }
}
