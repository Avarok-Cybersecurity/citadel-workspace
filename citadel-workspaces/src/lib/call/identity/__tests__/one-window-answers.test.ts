/**
 * One window of an account answers a call, and the caller says which (P2).
 *
 * The installed app and a browser tab on one session share no tab channel. Both rang, both
 * could answer, and the caller took two accepts for one call from one account as one. Each
 * window then believed the call was its own.
 *
 * Controls: the second accept from the SAME window, and an accept naming no window (an older
 * peer), are both the call's, so the refusal is of another window and nothing else. Removing
 * `acceptIsTheCalls` from the CallAccept case fails "takes the first answer"; removing the
 * CallAnswered case fails "stands down".
 */
import { describe, it, expect } from 'vitest';
import { callIdentity, CallIdentity } from '../call-identity';
import { stamped } from '../outgoing-stamp';
import { accept, CALL, harness, invited, ME, PEER, ringingOut, type Harness } from './call-harness';

describe('the caller', () => {
  it('takes the first answer, names it, and does not take a second window\'s', async () => {
    const h: Harness = harness();
    await ringingOut(h);
    const before: number = callIdentity.counted('second_answer');

    await h.manager.handleSignal(PEER, 'peer', accept('app-window'), ME);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.sent('CallAnswered')).toEqual([[PEER, { kind: 'CallAnswered', call_id: CALL, window: 'app-window' }]]);

    await h.manager.handleSignal(PEER, 'peer', accept('browser-tab'), ME);
    // Told again which window has the call: the one that answered second must hear it at all.
    expect(h.sent('CallAnswered').at(-1)).toEqual([PEER, { kind: 'CallAnswered', call_id: CALL, window: 'app-window' }]);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(callIdentity.counted('second_answer')).toBe(before + 1);
    callIdentity.callEnded();
  });

  it('takes the same window\'s accept again, and an older peer\'s that names none', async () => {
    const h: Harness = harness();
    await ringingOut(h);
    const before: number = callIdentity.counted('second_answer');
    await h.manager.handleSignal(PEER, 'peer', accept('app-window'), ME);
    await h.manager.handleSignal(PEER, 'peer', accept('app-window'), ME);
    await h.manager.handleSignal(PEER, 'peer', accept(), ME);
    expect(callIdentity.counted('second_answer')).toBe(before);
    expect(h.sent('CallAnswered')).toHaveLength(1);
    callIdentity.callEnded();
  });
});

describe('a window that rang', () => {
  it('stands down, saying nothing, when the caller names another window', async () => {
    const h: Harness = harness();
    await invited(h, ME);
    await h.manager.handleSignal(PEER, 'peer', { kind: 'CallAnswered', call_id: CALL, window: 'some-other-window' }, ME);
    expect(h.manager.getState()?.status).toBe('ended');
    // A decline or an end from here would reach the caller and undo the answer.
    expect(h.sent('CallDecline')).toEqual([]);
    expect(h.sent('CallEnd')).toEqual([]);
  });

  it('keeps the call when the caller names this one', async () => {
    const h: Harness = harness();
    await invited(h, ME);
    await h.manager.handleSignal(PEER, 'peer', { kind: 'CallAnswered', call_id: CALL, window: callIdentity.window }, ME);
    expect(h.manager.getState()?.status).toBe('ringing-in');
    expect(callIdentity.isConfirmedHere(CALL)).toBe(true);
    callIdentity.callEnded();
  });
});

describe('an accept', () => {
  it('leaves this tab naming its window, whoever built it', () => {
    const identity: CallIdentity = new CallIdentity('this-window');
    expect(stamped(PEER, accept(), identity)).toMatchObject({ kind: 'CallAccept', window: 'this-window' });
    // Nothing else is given a window: an invite is not an answer.
    expect(stamped(PEER, { kind: 'CallEnd', call_id: CALL, reason: 'hangup' }, identity)).not.toHaveProperty('window');
  });
});
