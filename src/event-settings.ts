import type { Settings } from "./sandbox";

export type EventEnv = Omit<Settings, "LINQ_API_KEY" | "LINQ_WEBHOOK_SECRET"> & {
  SANDBOX_LINQ_API_KEY?: string;
  SANDBOX_LINQ_WEBHOOK_SECRET?: string;
};

// Only the event's provider credentials may enter the sandbox code path. A
// retained old secret cannot activate messaging or verify signatures.
export function eventSettings(env: EventEnv): Settings {
  return {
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
    SIGNER_KEY: env.SIGNER_KEY,
    ARRIVE_DAILY: env.ARRIVE_DAILY,
  };
}
