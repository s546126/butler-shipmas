import worker from "./index";
import type { Env } from "./core";
import { Postgres } from "./postgres";

type OpcEnv = Omit<Env, "DB"> & {
  HYPERDRIVE: Pick<Hyperdrive, "connectionString">;
};

// A separate entry point prevents a missing binding from silently routing
// writes to D1. Only a signed webhook can schedule work after the response.
export default {
  async fetch(req: Request, env: OpcEnv, ctx: ExecutionContext) {
    if (!env.HYPERDRIVE?.connectionString)
      return Response.json({ ok: false }, { status: 503 });
    const DB = new Postgres(env.HYPERDRIVE.connectionString);
    const tasks: Promise<unknown>[] = [];
    try {
      return await worker.fetch(
        req,
        { ...env, DB },
        {
          waitUntil(task) {
            tasks.push(task);
          },
        },
      );
    } finally {
      ctx.waitUntil(
        Promise.allSettled(tasks).then(async (results) => {
          await DB.close();
          if (results.some((r) => r.status === "rejected"))
            throw new Error("Butler background operation failed");
        }),
      );
    }
  },
  async scheduled(event: ScheduledController, env: OpcEnv) {
    const DB = new Postgres(env.HYPERDRIVE.connectionString);
    try {
      await worker.scheduled(event, { ...env, DB });
    } finally {
      await DB.close();
    }
  },
} satisfies ExportedHandler<OpcEnv>;
