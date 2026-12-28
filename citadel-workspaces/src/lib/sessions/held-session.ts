/**
 * A held session that no connection has goes to this browser's token, not to a claim.
 *
 * A page holds each session it opens (attach-session.ts `holdSession`), and the agent then
 * refuses a `ClaimSession` for it once no connection has it
 * (connection_management_hold.rs). Every claim the page sends passes here
 * (websocket/session-management.ts), so each path that claims -- a tab starting, the leader
 * carrying its followers' sessions, a socket that was re-opened, the retry dialog -- presents
 * the token on that refusal and has the session as a claim would have given it.
 */
import { debugLog } from '../debug-config';

/** The agent's refusal of a claim for a held session that no connection has. */
export function isHeldForItsToken(error: unknown): boolean {
  return error instanceof Error && /\bSession \d+ is held\b/.test(error.message);
}

/**
 * After a claim of `cid` was refused with `refusal`: join with the token this browser kept, when
 * the refusal is the held one. Any other refusal is thrown as it came. A browser that kept no
 * token is told so, in words no reader of a claim's refusal takes for "another connection has
 * it": the session is on no connection, and a sign-in opens it.
 */
export async function joinHeld(cid: bigint, refusal: unknown): Promise<void> {
  if (!isHeldForItsToken(refusal)) throw refusal;
  const { browserAttach, joinWithRememberedToken } = await import('./attach-session');
  if (await joinWithRememberedToken(browserAttach, cid)) {
    debugLog('HeldSession', `${cid} is held; joined with this browser's token`);
    return;
  }
  throw new Error(`Session ${cid} is held, and this browser kept no token for it`);
}
