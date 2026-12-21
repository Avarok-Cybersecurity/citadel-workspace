/**
 * Bounded waits on the browser's kept sessions going back to the installed agent
 * (kept-sessions-back.ts, installed-agent-writer.ts). Pure over the writer's promises and a clock
 * (SBIO); hand-kept-sessions-back.ts binds them to this page.
 */
import type { Clock } from './installed-agent-writer';
import type { KeptSessionsBack } from './kept-sessions-back';

const NOT_BACK_IN_TIME: KeptSessionsBack = { kind: 'not-back-in-time' };

/** `back`, or `not-back-in-time` once `withinMs` has passed. */
export function withinBound(back: Promise<KeptSessionsBack>, withinMs: number, clock: Clock): Promise<KeptSessionsBack> {
  return Promise.race([back, clock.sleep(withinMs).then((): KeptSessionsBack => NOT_BACK_IN_TIME)]);
}

export interface SessionsReturningDeps {
  /** The giving back under way or owed (InstalledAgentWriter.returning), or null. */
  returning(): Promise<KeptSessionsBack> | null;
  /** Whether a restart this page asked for is under way (agent-update/restart-phase.ts). */
  restartUnderway(): boolean;
  readonly clock: Clock;
}

/** How often a restart under way is asked about while no giving back is owed yet. */
export const RESTART_POLL_MS: number = 500;

/**
 * Resolves once no session is on its way back: no restart under way and nothing owed or being
 * given back; or once `withinMs` has passed. Until then a session the agent lacks is "not yet".
 */
export async function untilSessionsReturned(deps: SessionsReturningDeps, withinMs: number): Promise<void> {
  const deadline: number = deps.clock.now() + withinMs;
  for (;;) {
    const left: number = deadline - deps.clock.now();
    if (left <= 0) return;
    const returning: Promise<KeptSessionsBack> | null = deps.returning();
    if (returning !== null) {
      await withinBound(returning, left, deps.clock);
      continue;
    }
    if (!deps.restartUnderway()) return;
    await deps.clock.sleep(Math.min(RESTART_POLL_MS, left));
  }
}
