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
 * account which it took (`answered_by`, on a `CallMediaState`: a signal every page already
 * reads, so one that predates this takes it as the caller's media unchanged), and every other
 * window of that account stands down. It travels by the peer, so it reaches a window nothing
 * else of ours can reach.
 */
import { eventEmitter } from '@/lib/event-emitter';
import type { CallSignalPayload } from '@/types/p2p-commands';
import type { CallManagerInternals } from '../call-manager-internals';
import type { CallState } from '../call-state';
import { closeIfFinished } from '../media-session-lifecycle';
import { callIdentity, type CallIdentity } from './call-identity';
import { CALL_ANSWERED_ELSEWHERE } from './identity-events';

type Accept = Extract<CallSignalPayload, { kind: 'CallAccept' }>;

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
  const state: CallState | null = m.getState();
  const answeredBy: string = identity.answeredBy(accept.call_id, from) ?? accept.window;
  if (state !== null) {
    const word: CallSignalPayload = { kind: 'CallMediaState', call_id: accept.call_id, media: state.selfMedia, answered_by: answeredBy };
    await m.transport.sendSignal(from, word).catch(() => undefined);
  }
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
 * window's part in the call ends here, with nothing sent, and `true` is returned. A decline or
 * an end from this window would reach the caller and undo what the person chose in the other.
 */
export async function standDownIfAnsweredElsewhere(
  m: CallManagerInternals,
  from: bigint,
  callId: string,
  answeredBy: string,
  identity: CallIdentity = callIdentity,
): Promise<boolean> {
  if (answeredBy === identity.window) {
    identity.confirmedHere(callId);
    return false;
  }
  const state: CallState | null = m.getState();
  // Only the caller can say who answered its call, and only to a window that received it.
  if (!state || state.caller !== from || !holdsTheCall(state)) return false;
  m.apply({ type: 'ended', reason: 'hangup' });
  await closeIfFinished(m);
  eventEmitter.emit(CALL_ANSWERED_ELSEWHERE, { callId });
  return true;
}
