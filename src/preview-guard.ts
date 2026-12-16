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
  // Personal Shortcuts: signer heartbeat, job lifetimes, file lifetime.
  osmEveryMs: 1100,
  signerAliveMs: 90 * 1000,
  jobRetakeMs: 2 * 60 * 1000,
  // A job not signed within this time gets the general Shortcut instead.
  jobTtlMs: 6 * 60 * 1000,
  maxJobs: 50,
  fileTtlMs: 24 * 60 * 60 * 1000,
  setupTtlMs: 30 * 60 * 1000,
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
  // Keyed by household and shopper, so two family members at two stores
  // each get their own broadcast and collection window.
  arrivals?: Record<string, Arrival>;
  // Arrival texts (broadcasts and shopper updates) have their own daily cap,
  // separate from model calls.
  arrive?: { day: string; n: number };
  // Arrival links, by keyed hash of the code, to the member pseudonym.
  links?: Record<string, string>;
  // Personal Shortcuts waiting for the Mac signer, when it last asked for
  // work, and download tokens of signed files with their expiry.
  jobs?: Record<string, SignJob>;
  signerSeen?: number;
  files?: Record<string, number>;
  // Next free OpenStreetMap request slot (one per second, all users).
  osmNext?: number;
}

export interface Place {
  brand: string;
  area?: string;
  address: string;
  lat: number;
  lon: number;
  km?: number;
}
export interface Setup {
  step: "name" | "brand" | "zip" | "pick" | "query";
  brand?: string;
  options?: Place[];
  zip?: string;
  lang?: "zh" | "en";
  at: number;
}
export interface SignJob {
  id: string;
  handle: string;
  lang: "zh" | "en";
  name: string;
  place: Place;
  chat: string;
  at: number;
  takenAt?: number;
  tries: number;
}

export interface Person {
  started?: boolean;
  name?: string;
  ver?: number;
  chat?: string;
  // The member's arrival link: the code's hash and the code, sealed.
  link?: string;
  code?: string;
  // When the Shortcut was last sent, and when its first arrival came in.
  cardAt?: number;
  installed?: number;
  // The member's store for the personal Shortcut, and the setup in progress.
  place?: Place;
  setup?: Setup;
}
export interface Arrival {
  by: string;
  name: string;
  store: string;
  at: number;
  household?: string;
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
      started?: boolean;
      bump?: boolean;
      retire?: boolean;
      cardAt?: number;
      installed?: number;
      place?: Place;
      setup?: Setup | null;
    }
  | { op: "osm-slot"; now: number }
  | { op: "job-add"; job: SignJob; now: number }
  | { op: "jobs-take"; now: number }
  | { op: "job-done"; id: string; file: string; now: number }
  | { op: "job-fail"; id: string; now: number }
  // Handled by the Durable Object itself, outside the state blob.
  | { op: "file-put"; file: string; data: string; now: number }
  | { op: "file-get"; file: string; now: number }
  | { op: "link-set"; handle: string; hash: string; sealed: string; name?: string }
  | { op: "link"; hash: string; ip: string; now: number }
  | { op: "arrive"; household: string; by: string; name: string; store: string; now: number; cost: number; cap: number }
  | { op: "arrival"; household: string; now: number }
  | { op: "spend"; n: number; now: number; cap: number; pool?: "arrive" }
  | { op: "jobs-expire"; now: number }

export type GuardReply =
  | {
      ok: true;
      turns?: Turn[];
      skip?: string[];
      people?: Record<string, Person>;
      arrival?: Arrival;
      arrivals?: Arrival[];
      expired?: string[];
      handle?: string;
      wait?: number;
      online?: boolean;
      jobs?: SignJob[];
      job?: SignJob;
      data?: string;
    }
  | { ok: false; reason: "replay" | "rate" | "busy" | "budget" | "bad" | "recent" | "unknown" };

const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

// Forget expired download tokens and return them so their files are deleted.
function dropFiles(s: GuardState, now: number) {
  s.files ??= {};
  const gone: string[] = [];
  for (const [f, exp] of Object.entries(s.files))
    if (exp <= now) {
      gone.push(f);
      delete s.files[f];
    }
  return gone;
}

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
    if (r.started !== undefined) {
      p.started = r.started;
      if (!r.started) delete p.chat;
    }
    if (typeof r.chat === "string") p.chat = r.chat.slice(0, 600);
    if (typeof r.cardAt === "number") p.cardAt = r.cardAt;
    if (typeof r.installed === "number") p.installed ??= r.installed;
    if (r.place) p.place = r.place;
    if (r.setup === null) delete p.setup;
    else if (r.setup) p.setup = r.setup;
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
  if (r.op === "osm-slot") {
    const at = Math.max(r.now, s.osmNext ?? 0);
    s.osmNext = at + LIMITS.osmEveryMs;
    return { ok: true, wait: at - r.now };
  }
  if (r.op === "job-add") {
    s.jobs ??= {};
    const online = !!s.signerSeen && r.now - s.signerSeen < LIMITS.signerAliveMs;
    if (!online) return { ok: true, online: false };
    if (Object.keys(s.jobs).length >= LIMITS.maxJobs) return { ok: false, reason: "busy" };
    for (const [id, j] of Object.entries(s.jobs)) if (j.handle === r.job.handle) delete s.jobs[id];
    s.jobs[r.job.id] = r.job;
    return { ok: true, online: true };
  }
  if (r.op === "jobs-take") {
    s.signerSeen = r.now;
    s.jobs ??= {};
    const jobs: SignJob[] = [];
    for (const [id, j] of Object.entries(s.jobs)) {
      if (r.now - j.at >= LIMITS.jobTtlMs) continue;
      if ((!j.takenAt || r.now - j.takenAt > LIMITS.jobRetakeMs) && jobs.length < 3) {
        j.takenAt = r.now;
        jobs.push(j);
      }
    }
    return { ok: true, jobs };
  }
  if (r.op === "job-done" || r.op === "job-fail") {
    const job = s.jobs?.[r.id];
    if (!job) return { ok: false, reason: "bad" };
    if (r.op === "job-fail" && ++job.tries < 3) {
      delete job.takenAt;
      return { ok: true };
    }
    delete s.jobs![r.id];
    let expired: string[] | undefined;
    if (r.op === "job-done") {
      expired = dropFiles(s, r.now);
      s.files![r.file] = r.now + LIMITS.fileTtlMs;
    }
    return { ok: true, job, expired };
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
  const arriveBudget = (n: number, cap: number) => {
    const day = utcDay(r.now as number);
    if (s.arrive?.day !== day) s.arrive = { day, n: 0 };
    if (s.arrive.n + n > cap) return false;
    s.arrive.n += n;
    return true;
  };
  if (r.op === "arrival") {
    // Everyone in this household who is shopping right now.
    const live = Object.entries(s.arrivals ?? {})
      .filter(([k, a]) => (k === r.household || k.startsWith(r.household + "|")) && r.now - a.at < LIMITS.collectForMs)
      .map(([, a]) => a);
    return { ok: true, arrival: live.at(-1), arrivals: live };
  }
  if (r.op === "arrive") {
    s.arrivals ??= {};
    for (const [h, a] of Object.entries(s.arrivals))
      if (r.now - a.at >= LIMITS.collectForMs) delete s.arrivals[h];
    // Debounce the same person at the same store; others are not blocked.
    const key = r.household + "|" + r.by;
    const last = s.arrivals[key];
    if (last && last.store.toLowerCase() === r.store.toLowerCase() && r.now - last.at < LIMITS.arriveEveryMs)
      return { ok: false, reason: "recent" };
    if (!arriveBudget(r.cost, r.cap)) return { ok: false, reason: "budget" };
    s.arrivals[key] = { by: r.by, name: r.name, store: r.store, at: r.now, household: r.household };
    return { ok: true };
  }
  if (r.op === "spend") {
    if (r.pool === "arrive") return arriveBudget(r.n, r.cap) ? { ok: true } : { ok: false, reason: "budget" };
    today(r.now);
    if (s.llm.n + r.n > r.cap) return { ok: false, reason: "budget" };
    s.llm.n += r.n;
    return { ok: true };
  }
  if (r.op === "jobs-expire") {
    // Jobs the signer never finished: the Worker sends the general Shortcut.
    const gone: SignJob[] = [];
    for (const [id, j] of Object.entries(s.jobs ?? {}))
      if (r.now - j.at >= LIMITS.jobTtlMs) {
        gone.push(j);
        delete s.jobs![id];
      }
    return { ok: true, jobs: gone, expired: dropFiles(s, r.now) };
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

type Storage = Pick<DurableObjectStorage, "get" | "put" | "delete" | "getAlarm" | "setAlarm">;

export class PreviewGuard {
  constructor(
    protected readonly ctx: { storage: Storage },
    _env: unknown,
  ) {}
  // Called with signing jobs that ran out of time; the event Worker's
  // subclass texts those members the general Shortcut.
  protected async expired(_jobs: SignJob[]) {}
  private async dropFiles(files?: string[]) {
    for (const f of files ?? []) await this.ctx.storage.delete("file:" + f);
  }
  async alarm() {
    const state = (await this.ctx.storage.get<GuardState>("state")) ?? emptyState();
    const now = Date.now();
    const reply = step(state, { op: "jobs-expire", now });
    await this.ctx.storage.put("state", state);
    if (reply.ok) {
      await this.dropFiles(reply.expired);
      if (reply.jobs?.length) await this.expired(reply.jobs);
    }
    const next = Object.values(state.jobs ?? {}).map((j) => j.at + LIMITS.jobTtlMs);
    if (next.length) await this.ctx.storage.setAlarm(Math.max(Math.min(...next), now + 1000));
  }
  async fetch(req: Request) {
    let r: GuardRequest;
    try {
      r = await req.json();
    } catch {
      return Response.json({ ok: false, reason: "bad" });
    }
    if (r.op === "file-put" || r.op === "file-get") {
      const f = r as { file: string; data?: string; now: number };
      const op = r.op;
      if (!/^[0-9A-Za-z]{16,40}$/.test(f.file ?? "")) return Response.json({ ok: false, reason: "bad" });
      if (op === "file-put") {
        await this.ctx.storage.put("file:" + f.file, f.data);
        return Response.json({ ok: true });
      }
      const st = (await this.ctx.storage.get<GuardState>("state")) ?? emptyState();
      const exp = st.files?.[f.file];
      if (!exp || exp <= f.now) {
        if (exp) await this.ctx.storage.delete("file:" + f.file);
        return Response.json({ ok: false, reason: "bad" });
      }
      return Response.json({ ok: true, data: await this.ctx.storage.get<string>("file:" + f.file) });
    }
    const state = (await this.ctx.storage.get<GuardState>("state")) ?? emptyState();
    const reply = step(state, r);
    await this.ctx.storage.put("state", state);
    if (reply.ok) await this.dropFiles(reply.expired);
    // A queued job wakes the object when it runs out of time.
    if (r.op === "job-add" && reply.ok && reply.online && !(await this.ctx.storage.getAlarm()))
      await this.ctx.storage.setAlarm(r.job.at + LIMITS.jobTtlMs);
    return Response.json(reply);
  }
}
