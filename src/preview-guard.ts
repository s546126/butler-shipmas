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
  // One broadcast per household per quarter hour; replies collected for 30 min.
  arriveEveryMs: 15 * 60 * 1000,
  collectForMs: 30 * 60 * 1000,
  // Arrival links: page views, tests and arrivals per minute.
  linkPerIp: 30,
  linkMissesPerIp: 10,
  linkPerCode: 12,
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
  // Arrival broadcasts. People are keyed by member pseudonym: a display
  // name, the arrive-token version (bumped to revoke) and the Linq chat id,
  // sealed with a Worker secret. Arrivals are keyed by household.
  people?: Record<string, Person>;
  arrivals?: Record<string, Arrival>;
  // Arrival links, by keyed hash of the code, to the member pseudonym.
  links?: Record<string, string>;
}

export interface Person {
  name?: string;
  ver?: number;
  chat?: string;
  // The member's arrival link: the code's hash and the code, sealed.
  link?: string;
  code?: string;
  // When the Shortcut was last sent, and when its first arrival came in.
  cardAt?: number;
  installed?: number;
}
export interface Arrival {
  by: string;
  name: string;
  store: string;
  at: number;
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
  | { op: "report"; tiers: string[]; now: number }
  | { op: "person"; handles: string[] }
  | {
      op: "person-set";
      handle: string;
      name?: string;
      chat?: string;
      bump?: boolean;
      retire?: boolean;
      cardAt?: number;
      installed?: number;
    }
  | { op: "link-set"; handle: string; hash: string; sealed: string; name?: string }
  | { op: "link"; hash: string; ip: string; now: number }
  | { op: "arrive"; household: string; by: string; name: string; store: string; now: number; cost: number; cap: number }
  | { op: "arrival"; household: string; now: number }
  | { op: "spend"; n: number; now: number; cap: number };

export type GuardReply =
  | {
      ok: true;
      turns?: Turn[];
      skip?: string[];
      people?: Record<string, Person>;
      arrival?: Arrival;
      handle?: string;
    }
  | { ok: false; reason: "replay" | "rate" | "busy" | "budget" | "bad" | "recent" | "unknown" };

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
  const today = (now: number) => {
    const day = utcDay(now);
    if (s.llm.day !== day) s.llm = { day, n: 0 };
  };
  if (r.op === "person") {
    const people: Record<string, Person> = {};
    for (const h of r.handles.slice(0, 50)) if (s.people?.[h]) people[h] = s.people[h];
    return { ok: true, people };
  }
  if (r.op === "person-set") {
    s.people ??= {};
    const p = (s.people[r.handle] ??= {});
    if (typeof r.name === "string") p.name = r.name.slice(0, 20);
    if (typeof r.chat === "string") p.chat = r.chat.slice(0, 600);
    if (typeof r.cardAt === "number") p.cardAt = r.cardAt;
    if (typeof r.installed === "number") p.installed ??= r.installed;
    // Retire older signed keys without touching the member's link.
    if (r.retire) p.ver = (p.ver ?? 0) + 1;
    if (r.bump) {
      // Revoking cancels both the signed key and the arrival link.
      p.ver = (p.ver ?? 0) + 1;
      if (p.link && s.links?.[p.link] === r.handle) delete s.links[p.link];
      delete p.link;
      delete p.code;
    }
    return { ok: true, people: { [r.handle]: p } };
  }
  if (r.op === "link-set") {
    s.people ??= {};
    s.links ??= {};
    const p = (s.people[r.handle] ??= {});
    if (p.link && s.links[p.link] === r.handle) delete s.links[p.link];
    if (typeof r.name === "string") p.name = r.name.slice(0, 20);
    // A new link replaces any older signed key, so a key that was shared
    // in a screenshot stops working once the member switches to a link.
    p.ver = (p.ver ?? 0) + 1;
    p.link = r.hash;
    p.code = r.sealed.slice(0, 200);
    s.links[r.hash] = r.handle;
    return { ok: true, people: { [r.handle]: p } };
  }
  if (r.op === "link") {
    const minute = (key: string) => {
      const list = (s.hits[key] ?? []).filter((t) => t > r.now - 60_000);
      s.hits[key] = list;
      return list;
    };
    const ip = minute("a:" + r.ip),
      misses = minute("am:" + r.ip),
      code = minute("ac:" + r.hash);
    if (ip.length >= LIMITS.linkPerIp || misses.length >= LIMITS.linkMissesPerIp || code.length >= LIMITS.linkPerCode)
      return { ok: false, reason: "rate" };
    ip.push(r.now);
    const handle = s.links?.[r.hash];
    const p = handle ? s.people?.[handle] : undefined;
    if (!handle || !p || p.link !== r.hash) {
      misses.push(r.now);
      return { ok: false, reason: "unknown" };
    }
    code.push(r.now);
    return { ok: true, handle, people: { [handle]: p } };
  }
  if (r.op === "arrival") {
    const a = s.arrivals?.[r.household];
    return { ok: true, arrival: a && r.now - a.at < LIMITS.collectForMs ? a : undefined };
  }
  if (r.op === "arrive") {
    s.arrivals ??= {};
    for (const [h, a] of Object.entries(s.arrivals))
      if (r.now - a.at >= LIMITS.collectForMs) delete s.arrivals[h];
    const last = s.arrivals[r.household];
    if (last && r.now - last.at < LIMITS.arriveEveryMs) return { ok: false, reason: "recent" };
    today(r.now);
    if (s.llm.n + r.cost > r.cap) return { ok: false, reason: "budget" };
    s.llm.n += r.cost;
    s.arrivals[r.household] = { by: r.by, name: r.name, store: r.store, at: r.now };
    return { ok: true };
  }
  if (r.op === "spend") {
    today(r.now);
    if (s.llm.n + r.n > r.cap) return { ok: false, reason: "budget" };
    s.llm.n += r.n;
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
