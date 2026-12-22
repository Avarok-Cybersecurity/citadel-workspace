/**
 * A call-control signal is acted on only by the call it was addressed to (P1).
 *
 * The call manager used to be told who sent a signal and never who it was FOR: that was checked
 * once, upstream, against whichever account the tab believed it was at that moment. And only an
 * invite's sender was looked at: a heartbeat or a keyframe request naming the right call was
 * acted on whoever sent it.
 *
 * Controls are the paired cases: the same signal, addressed to this account or sent by a
 * participant, IS acted on. Removing `isNotThisCalls` from handleInboundSignal fails the first,
 * third and fourth cases.
 */
import { describe, it, expect } from 'vitest';
import { callIdentity, type NotForThisCall } from '../call-identity';
import { signalRefusal, type SignalInQuestion } from '../signal-gate';
import type { CallSignalPayload } from '@/types/p2p-commands';
import { accept, CALL, harness, invited, ME, PEER, ringingOut, type Harness } from './call-harness';
import type { CallState } from '../../call-state';

const ANOTHER_ACCOUNT: bigint = 9n;
const STRANGER: bigint = 77n;

describe('a call signal', () => {
  it('addressed to another account does not ring here', async () => {
    const h: Harness = harness();
    const before: number = callIdentity.counted('wrong_recipient');
    await invited(h, ANOTHER_ACCOUNT);
    expect(h.manager.getState()).toBeNull();
    expect(callIdentity.counted('wrong_recipient')).toBe(before + 1);
  });

  it('addressed to this account rings', async () => {
    const h: Harness = harness();
    await invited(h, ME);
    expect(h.manager.getState()?.status).toBe('ringing-in');
  });

  it('an accept addressed to another account does not connect this call', async () => {
    const h: Harness = harness();
    await ringingOut(h);
    await h.manager.handleSignal(PEER, 'peer', accept(), ANOTHER_ACCOUNT);
    expect(h.openSession).not.toHaveBeenCalled();
    await h.manager.handleSignal(PEER, 'peer', accept(), ME);
    expect(h.openSession).toHaveBeenCalledTimes(1);
  });

  it('from someone outside the call steers nothing, though it names the call', async () => {
    const h: Harness = harness();
    await ringingOut(h);
    await h.manager.handleSignal(PEER, 'peer', accept(), ME);
    const before: number = callIdentity.counted('not_a_participant');

    await h.manager.handleSignal(STRANGER, 'x', { kind: 'CallKeyframeRequest', call_id: CALL, track: 1 }, ME);
    await h.manager.handleSignal(STRANGER, 'x', { kind: 'CallEnd', call_id: CALL, reason: 'hangup' }, ME);
    expect(h.keyframes).not.toHaveBeenCalled();
    expect(h.manager.getState()?.status).not.toBe('ended');
    expect(callIdentity.counted('not_a_participant')).toBe(before + 2);

    // The same request from the participant is acted on.
    await h.manager.handleSignal(PEER, 'peer', { kind: 'CallKeyframeRequest', call_id: CALL, track: 1 }, ME);
    expect(h.keyframes).toHaveBeenCalledWith(1);
  });

  it('is judged in order: whose account, which call, which sender', () => {
    const state: CallState = { callId: CALL, participants: new Map([[PEER, {}]]) } as unknown as CallState;
    const beat: CallSignalPayload = { kind: 'CallHeartbeat', call_id: CALL };
    const ask = (over: Partial<SignalInQuestion>): NotForThisCall | null =>
      signalRefusal({ to: ME, selfCid: ME, from: PEER, signal: beat, state, ...over });
    expect(ask({})).toBeNull();
    expect(ask({ to: ANOTHER_ACCOUNT })).toBe('wrong_recipient');
    expect(ask({ to: ANOTHER_ACCOUNT, from: STRANGER })).toBe('wrong_recipient');
    expect(ask({ signal: { ...beat, call_id: 'older' } })).toBe('unknown_call');
    expect(ask({ state: null })).toBe('unknown_call');
    expect(ask({ from: STRANGER })).toBe('not_a_participant');
    // A caller that cannot know the recipient (a tab ending its own call locally) is not refused for it.
    expect(ask({ to: undefined })).toBeNull();
  });
});
