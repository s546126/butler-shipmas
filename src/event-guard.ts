// The event Worker's Durable Object: the preview guard plus texting members
// the general Shortcut when their personal one was not signed in time.
import { PreviewGuard, type SignJob } from "./preview-guard";
import { sendSigned } from "./sandbox";
import { eventSettings, type EventEnv } from "./event-settings";

export class EventGuard extends PreviewGuard {
  constructor(
    ctx: ConstructorParameters<typeof PreviewGuard>[0],
    private readonly env: EventEnv,
  ) {
    super(ctx, env);
  }
  protected override async expired(jobs: SignJob[]) {
    const settings = eventSettings(this.env);
    for (const job of jobs) await sendSigned(settings, job, undefined).catch(() => {});
  }
}
