/**
 * Resuming, at page start, a session the agent already holds.
 *
 * Lifted out of `use-auto-claim-session` with its I/O injected, because two
 * live defects were decisions this made on one bad reading:
 *
 *   - One failed WebSocket during start-up, or one unanswered GetSessions, was
 *     final: the loader either gave up (and redirected to /connect while the
 *     agent still held the session) or went on without a started connection
 *     manager and waited for ever on "taking longer than expected". Reaching the
 *     agent is now retried with backoff before anything is concluded.
 *   - A session held by ANOTHER browser was adopted anyway: the agent refused
 *     the claim, the tab selected it, and the workspace it asked for never came.
 *     That is now its own answer, for the loader to offer the takeover.
 *   - A session the agent listed and then ended when claimed (it was reconnecting
 *     to a server that still held the old link) threw into a generic toast, and
 *     the loader timed out to /connect: a server picker, for an account whose
 *     sign-in form was the one thing that could help. That is its own answer too.
 *   - An in-page agent starts with the page and answers before its kept sessions are signed in
 *     again, so every reload read "no sessions" and landed on /connect. An answer without the
 *     session this tab expects is now "not yet", asked again for a limited time.
 *   - A device another one added has no kept session to wait for: its own key signs it in.
 */
import { pickSessionToClaim, type SessionChoice } from '@/lib/sessions/pick-session-to-claim';
import { calculateBackoffDelay } from '@/lib/utils/retry-utils';
import { isEndedByTheAgent, type ClaimOutcome } from '@/lib/sessions/claim-session';
import type { TabUserContext } from '@/lib/tab-context';
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import { OWN_KEY_AFTER, type ExpectedSession } from '@/lib/sessions/expected-session';
import type { OwnKeyReturn } from '@/lib/device-pairing/return-with-own-key';
import type { SessionInformation, SignedOutSession } from 'citadel-workspace-client-ts';

export type StartClaim =
  /** Username and server too: the claimant activates the session, and the activation names them. */
  | { kind: 'claimed'; cid: bigint; username: string; server: string }
  | { kind: 'nothing-to-claim' }
  /** Every attempt went unanswered; nothing about the sessions is known. */
  | { kind: 'agent-unreachable' }
  | { kind: 'held-by-another-connection'; username: string }
  /** No window has it, and the agent gives it to this browser only for a proof of the account. */
  | { kind: 'needs-sign-in'; username: string; server: string }
  /** The in-page agent answers, and had not signed the expected session in when the wait ran out. */
  | { kind: 'not-back-yet'; expected: ExpectedSession }
  /** The agent had the session listed, then ended it: signing in to it is the way back. */
  | { kind: 'session-ended'; username: string; server: string; reason: string };

export interface StartClaimIO {
  /** True once the connection manager is up; false when it is not (yet). */
  ready: () => Promise<boolean>;
  activeSessions: () => Promise<ActiveSessionsResult>;
  /** The session an in-page agent may still be signing in; null when none, or with an installed agent. */
  expected: () => Promise<ExpectedSession | null>;
  /** Signs the expected session back in with this device's own key, where it has one. */
  returnWithOwnKey: (expected: ExpectedSession) => Promise<OwnKeyReturn>;
  selection: () => Promise<TabUserContext | null>;
  clearSelection: () => Promise<void>;
  select: (session: SessionInformation) => Promise<void>;
  claim: (cid: bigint) => Promise<ClaimOutcome>;
  /** Drop any cached session list: it still names the session the agent just ended. */
  forgetSessions: () => void;
  sleep: (ms: number) => Promise<void>;
}

export interface StartRetry {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

/** The agent's answer, or null when no attempt got one. */
async function reachAgent(io: StartClaimIO, retry: StartRetry): Promise<ActiveSessionsResult | null> {
  for (let attempt: number = 0; attempt < retry.maxAttempts; attempt++) {
    if (attempt > 0) await io.sleep(calculateBackoffDelay(attempt - 1, retry));
    if (!(await io.ready())) continue;
    const answer: ActiveSessionsResult = await io.activeSessions();
    if (answer.ok) return answer;
  }
  return null;
}

/** Asks again while the in-page agent may still be signing the expected session in. */
async function awaitExpected(io: StartClaimIO, first: ActiveSessionsResult, retry: StartRetry): Promise<SessionInformation[] | StartClaim> {
  let answer: ActiveSessionsResult = first;
  for (let attempt: number = 1; ; attempt++) {
    const expected: ExpectedSession | null = await io.expected();
    if (expected === null || answer.sessions.some((s: SessionInformation) => s.cid === expected.cid)) return answer.sessions;
    const out: SignedOutSession | undefined = answer.signedOut.find((s: SignedOutSession) => s.cid === expected.cid);
    if (out) return { kind: 'session-ended', username: expected.username, server: expected.server, reason: out.reason };
    if (attempt >= retry.maxAttempts) return { kind: 'not-back-yet', expected };
    const own: OwnKeyReturn = attempt === OWN_KEY_AFTER ? await io.returnWithOwnKey(expected) : { kind: 'no-key' };
    if (own.kind === 'refused') return { kind: 'session-ended', username: expected.username, server: expected.server, reason: own.reason };
    if (own.kind !== 'signed-in') await io.sleep(calculateBackoffDelay(attempt - 1, retry));
    io.forgetSessions();
    answer = await io.activeSessions();
  }
}

/** `retry` bounds reaching the agent; `keptRetry` then bounds waiting for the expected session. */
export async function claimOnStart(io: StartClaimIO, retry: StartRetry, keptRetry: StartRetry): Promise<StartClaim> {
  const answer: ActiveSessionsResult | null = await reachAgent(io, retry);
  if (answer === null) return { kind: 'agent-unreachable' };
  const sessions: SessionInformation[] | StartClaim = await awaitExpected(io, answer, keptRetry);
  if (!Array.isArray(sessions)) return sessions;
  if (sessions.length === 0) return { kind: 'nothing-to-claim' };

  const existing: TabUserContext | null = await io.selection();
  // Reached only on an answered query, so a stale selection really is stale.
  const { session, staleSelection }: SessionChoice = pickSessionToClaim(sessions, existing?.selectedCid);
  if (staleSelection) await io.clearSelection();
  if (!session) return { kind: 'nothing-to-claim' };

  let outcome: ClaimOutcome;
  try {
    outcome = await io.claim(session.cid);
  } catch (error: unknown) {
    if (!isEndedByTheAgent(error)) throw error;
    io.forgetSessions();
    const server: string = session.server_host ?? session.server_address;
    return { kind: 'session-ended', username: session.username, server, reason: error.message };
  }
  if (outcome.status === 'held-by-another-connection') {
    return { kind: 'held-by-another-connection', username: session.username };
  }
  if (outcome.status === 'needs-sign-in') {
    return { kind: 'needs-sign-in', username: session.username, server: session.server_host ?? session.server_address };
  }
  await io.select(session);
  return { kind: 'claimed', cid: session.cid, username: session.username, server: session.server_address };
}
