/**
 * One window of an account answers a call, and the caller says which.
 *
 * An invite reaches every window of the account it is for: every tab of a browser, and every
 * window attached to the session through one agent (the installed app beside a browser tab).
 * Tabs of one browser tell each other who answered over their own channel
 * (call-taken-elsewhere.ts). Windows that share no such channel had nothing: both rang, both
 * could answer, and the caller received two accepts for one call from one account, which it
 * could not tell apart and treated as one. Two windows then each believed the call was theirs,
 * with one media session between them.
 *
 * So an accept names the window it comes from, the caller takes the first and tells the
 * account which it took (`CallAnswered`), and every other window of that account stands down.
 * It travels by the peer, so it reaches a window nothing else of ours can reach.
 */
import { eventEmitter } from '@/lib/event-emitter';
import type { CallSignalPayload } from '@/types/p2p-commands';
import type { CallManagerInternals } from '../call-manager-internals';
import type { CallState } from '../call-state';
import { closeIfFinished } from '../media-session-lifecycle';
import { callIdentity, type CallIdentity } from './call-identity';

/** Emitted when this window stood down because the caller named another as the one that answered. */
export const CALL_ANSWERED_ELSEWHERE: 'call:answered-elsewhere' = 'call:answered-elsewhere';

type Accept = Extract<CallSignalPayload, { kind: 'CallAccept' }>;
type Answered = Extract<CallSignalPayload, { kind: 'CallAnswered' }>;

/**
 * The caller's side. Whether this accept is the one the call goes on with: the first from that
 * account, or the same window again. A peer that names no window is taken as it always was.
 */
export async function acceptIsTheCalls(
  m: CallManagerInternals,
  from: bigint,
  accept: Accept,
  identity: CallIdentity = callIdentity,
): Promise<boolean> {
  if (typeof accept.window !== 'string') return true;
  const standing: 'first' | 'same' | 'another' = identity.answered(accept.call_id, from, accept.window);
  if (standing === 'same') return true;
  // Said on the first answer and again on every other: the windows still ringing must hear it
  // once, and a window that answered second must hear it at all.
  const window: string = identity.answeredBy(accept.call_id, from) ?? accept.window;
  await m.transport.sendSignal(from, { kind: 'CallAnswered', call_id: accept.call_id, window }).catch(() => undefined);
  if (standing === 'first') return true;
  identity.count('second_answer');
  return false;
}

/** The statuses in which a window still has something of the call to give up. */
function holdsTheCall(state: CallState): boolean {
  return state.status === 'ringing-in' || state.status === 'connecting' || state.status === 'active';
}

/**
 * The callee's side. The caller named the window that answered: if it is not this one, this
 * window's part in the call ends here, with nothing sent. A decline or an end from this window
 * would reach the caller and undo what the person chose in the other.
 */
export async function standDownIfAnsweredElsewhere(
  m: CallManagerInternals,
  from: bigint,
  answered: Answered,
  identity: CallIdentity = callIdentity,
): Promise<void> {
  if (answered.window === identity.window) {
    identity.confirmedHere(answered.call_id);
    return;
  }
  const state: CallState | null = m.getState();
  // Only the caller can say who answered its call, and only to a window that received it.
  if (!state || state.caller !== from || !holdsTheCall(state)) return;
  m.apply({ type: 'ended', reason: 'hangup' });
  await closeIfFinished(m);
  eventEmitter.emit(CALL_ANSWERED_ELSEWHERE, { callId: answered.call_id });
}
