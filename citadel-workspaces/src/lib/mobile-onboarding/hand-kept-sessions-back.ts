/**
 * This page's way to bring the installed agent's sessions back after it restarts, and to wait for
 * them: the leader tab's writer (installed-agent-writer.ts) gives the browser's copy back on its
 * own whenever the agent returns, and so does the page with the sessions it signed in itself
 * (page-session-keeper.ts); these let the update flow and the "signed out" report wait for
 * that. Bound to the page's writer and clock; the waits themselves are kept-sessions-wait.ts.
 */
import { RESTART_DEADLINE_MS } from '@/lib/agent-update/restart-flow';
import { agentRestartUnderway } from '@/lib/agent-update/restart-phase';
import type { KeptSessionsBack } from './kept-sessions-back';
import { together } from './kept-sessions-together';
import { untilSessionsReturned, withinBound } from './kept-sessions-wait';
import { thisPagesSessions } from './page-session-keeper';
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
 * not lead, or nobody signed in here: there is nothing to give back from here).
 */
export function handKeptSessionsBack(withinMs: number): Promise<KeptSessionsBack> {
  const none: KeptSessionsBack = { kind: 'no-browser-copy' };
  const copies: Promise<[KeptSessionsBack, KeptSessionsBack]> = Promise.all([theInstalledWriter()?.keptSessionsBack() ?? none, thisPagesSessions()?.back() ?? none]);
  return withinBound(copies.then(([browsers, own]): KeptSessionsBack => together(browsers, own)), withinMs, PAGE_CLOCK);
}

/** The giving back under way or owed, of the browser's copy or of this page's own. */
const returning = (): Promise<KeptSessionsBack> | null => theInstalledWriter()?.returning() ?? thisPagesSessions()?.returning() ?? null;

/** Whether a session the agent lacks may still be on its way back to it. */
export function keptSessionsComingBack(): boolean {
  return agentRestartUnderway() || returning() !== null;
}

/** Resolves once no session is on its way back, within KEPT_SESSIONS_GRACE_MS. */
export function keptSessionsReturned(): Promise<void> {
  return untilSessionsReturned({
    returning,
    restartUnderway: agentRestartUnderway,
    clock: PAGE_CLOCK,
  }, KEPT_SESSIONS_GRACE_MS);
}
