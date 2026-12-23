/**
 * Whether a call-control signal is for the call this tab has.
 *
 * The call manager was handed a sender and a signal and nothing about who the signal was
 * addressed to: that was checked once, further up, against whichever account the tab believed
 * it was at that moment. And only an invite's sender was ever looked at; a heartbeat, a
 * keyframe request or a link report for the right call id was acted on whoever sent it.
 *
 * Three questions, in order: is it addressed to this call's account, is it about this call,
 * and is its sender in this call. An invite answers only the first, since it is what makes a
 * sender a participant.
 */
import type { CallSignalPayload } from '@/types/p2p-commands';
import type { CallState } from '../call-state';
import type { CallManagerInternals } from '../call-manager-internals';
import { callIdentity, type CallIdentity, type NotForThisCall } from './call-identity';

export interface SignalInQuestion {
  /** The account the signal was delivered for; undefined from a caller that cannot know. */
  to: bigint | undefined;
  selfCid: bigint;
  from: bigint;
  signal: CallSignalPayload;
  state: CallState | null;
}

/** Why the signal is not acted on, or null when it is this call's. */
export function signalRefusal(q: SignalInQuestion): NotForThisCall | null {
  if (q.to !== undefined && q.to !== q.selfCid) return 'wrong_recipient';
  if (q.signal.kind === 'CallInvite') return null;
  if (q.state === null || q.signal.call_id !== q.state.callId) return 'unknown_call';
  if (!q.state.participants.has(q.from)) return 'not_a_participant';
  return null;
}

/** `signalRefusal` for a manager's call, counting what it refuses. True when the signal is dropped. */
export function isNotThisCalls(
  m: Pick<CallManagerInternals, 'selfCid' | 'getState'>,
  from: bigint,
  signal: CallSignalPayload,
  to: bigint | undefined,
  identity: CallIdentity = callIdentity,
): boolean {
  const refusal: NotForThisCall | null = signalRefusal({ to, selfCid: m.selfCid, from, signal, state: m.getState() });
  if (refusal !== null) identity.count(refusal);
  return refusal !== null;
}
