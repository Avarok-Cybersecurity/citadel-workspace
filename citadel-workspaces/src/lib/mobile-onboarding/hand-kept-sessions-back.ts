/**
 * This page's way to bring the installed agent's sessions back after it restarts, and to wait for
 * them: the leader tab's writer (installed-agent-writer.ts) gives the browser's copy back on its
 * own whenever the agent returns; these let the update flow and the "signed out" report wait for
 * that. Bound to the page's writer and clock; the waits themselves are kept-sessions-wait.ts.
 */
import { RESTART_DEADLINE_MS } from '@/lib/agent-update/restart-flow';
import { agentRestartUnderway } from '@/lib/agent-update/restart-phase';
import type { InstalledAgentWriter } from './installed-agent-writer';
import type { KeptSessionsBack } from './kept-sessions-back';
import { untilSessionsReturned, withinBound } from './kept-sessions-wait';
import { PAGE_CLOCK, theInstalledWriter } from './resolve-agent-transport';

/**
 * How long sessions may take to come back once the agent restarts: the whole restart deadline,
 * which covers the agent coming back, the giving back and each sign-in after it. The "signed out"
 * report waits this long at most while a giving back is owed or under way.
 */
export const KEPT_SESSIONS_GRACE_MS: number = RESTART_DEADLINE_MS;

/**
 * Hands the browser's kept sessions back to the installed agent now (or joins the giving back
 * under way, or owed while the agent is away), and resolves once the agent holds them again:
 * `given-back` says which it holds and which it could not sign in (`notRestored`). Resolves
 * `not-back-in-time` after `withinMs`, and `no-browser-copy` in a tab that keeps no copy (it does
 * not lead, or this browser never ran an agent: there is nothing to give back from here).
 */
export function handKeptSessionsBack(withinMs: number): Promise<KeptSessionsBack> {
  const writer: InstalledAgentWriter | null = theInstalledWriter();
  if (writer === null) return Promise.resolve({ kind: 'no-browser-copy' });
  return withinBound(writer.keptSessionsBack(), withinMs, PAGE_CLOCK);
}

/** Whether a session the agent lacks may still be on its way back to it. */
export function keptSessionsComingBack(): boolean {
  return agentRestartUnderway() || (theInstalledWriter()?.returning() ?? null) !== null;
}

/** Resolves once no session is on its way back, within KEPT_SESSIONS_GRACE_MS. */
export function keptSessionsReturned(): Promise<void> {
  return untilSessionsReturned({
    returning: (): Promise<KeptSessionsBack> | null => theInstalledWriter()?.returning() ?? null,
    restartUnderway: agentRestartUnderway,
    clock: PAGE_CLOCK,
  }, KEPT_SESSIONS_GRACE_MS);
}
