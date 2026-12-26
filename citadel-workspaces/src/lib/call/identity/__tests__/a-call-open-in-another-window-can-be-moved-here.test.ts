/**
 * A call whose media another window of this session holds is kept, said to be there, and can
 * be moved here.
 *
 * An agent keeps one media session per peer, held by one window. A window whose open was
 * refused for that reason used to fail its call with the agent's sentence and tell the peer the
 * call had ended in error, while the call was alive in the other window.
 *
 * Real: the manager, the session lifecycle, the ledger, the notice's event. Stood in: the
 * transport, which refuses as the agent does.
 *
 * Controls: a refusal for any other reason still fails the call and tells the peer (the second
 * case). Removing the OWNED_BY_ANOTHER_WINDOW line from openSessionOnce fails the first and third.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { callIdentity } from '../call-identity';
import { CALL_HELD_ELSEWHERE } from '../identity-events';
import { OWNED_BY_ANOTHER_WINDOW } from '../outgoing-stamp';
import { accept, CALL, harness, ME, PEER, ringingOut, type Harness } from './call-harness';

async function inCall(): Promise<Harness> {
  const h: Harness = harness();
  await ringingOut(h);
  await h.manager.handleSignal(PEER, 'peer', accept(), ME);
  expect(h.manager.getState()?.status).toBe('active');
  h.openSession.mockClear();
  h.sendSignal.mockClear();
  return h;
}

describe('a call whose media another window holds', () => {
  it('is kept, says so, and tells the peer nothing', async () => {
    const h: Harness = await inCall();
    const said: Mock = vi.fn();
    const off: () => void = eventEmitter.on(CALL_HELD_ELSEWHERE, said);
    h.openSession.mockRejectedValue(new Error(OWNED_BY_ANOTHER_WINDOW));

    await h.settle(h.manager.reopenMedia(false));

    expect(h.manager.getState()?.status).toBe('active');
    expect(h.sent('CallEnd')).toEqual([]);
    expect(said).toHaveBeenCalledWith({ held: true });
    expect(callIdentity.peersHeldElsewhere()).toEqual([PEER]);
    off();
    await h.manager.end('hangup');
    expect(callIdentity.peersHeldElsewhere()).toEqual([]);
  });

  it('still fails, and says so to the peer, when the refusal is anything else', async () => {
    const h: Harness = await inCall();
    h.openSession.mockRejectedValue(new Error('peer disconnected while the media session was opening'));
    await h.settle(h.manager.reopenMedia(false));
    expect(h.manager.getState()?.status).toBe('failed');
    expect(h.sent('CallEnd')).toHaveLength(1);
    expect(callIdentity.peersHeldElsewhere()).toEqual([]);
  });

  it('moves here on one open that takes the session over, and the notice goes', async () => {
    const h: Harness = await inCall();
    h.openSession.mockRejectedValueOnce(new Error(OWNED_BY_ANOTHER_WINDOW));
    await h.settle(h.manager.reopenMedia(false));
    const said: Mock = vi.fn();
    const off: () => void = eventEmitter.on(CALL_HELD_ELSEWHERE, said);
    h.openSession.mockClear();
    h.openSession.mockResolvedValue(undefined);

    await h.settle(h.manager.reopenMedia(true));

    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledWith(PEER, { takeOver: true, callId: CALL });
    expect(said).toHaveBeenCalledWith({ held: false });
    expect(callIdentity.peersHeldElsewhere()).toEqual([]);
    expect(h.manager.getState()?.status).toBe('active');
    off();
    await h.manager.end('hangup');
  });

  it('is found by a refused frame: one re-open that takes nothing, then the notice, and no more', async () => {
    // The agent refuses this window's frames because another window holds the session. The
    // refusal opens the session again (send-refusal.ts); that open is refused by name, and the
    // call is kept and said to be elsewhere, not failed. Two windows cannot take turns.
    const h: Harness = await inCall();
    h.openSession.mockRejectedValue(new Error(OWNED_BY_ANOTHER_WINDOW));

    await h.settle(h.manager.mediaRefused(PEER, 'this call\'s media is open in another window of this session'));

    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledWith(PEER, { takeOver: false, callId: CALL });
    expect(h.manager.getState()?.status).toBe('active');
    expect(h.sent('CallEnd')).toEqual([]);
    expect(callIdentity.peersHeldElsewhere()).toEqual([PEER]);

    // A later refusal about that peer is no longer a refused frame of a session held here.
    await h.settle(h.manager.mediaRefused(PEER, 'again'));
    expect(h.openSession).toHaveBeenCalledTimes(1);
    await h.manager.end('hangup');
  });

  it('is not opened again by a re-open that takes nothing over', async () => {
    const h: Harness = await inCall();
    h.openSession.mockRejectedValueOnce(new Error(OWNED_BY_ANOTHER_WINDOW));
    await h.settle(h.manager.reopenMedia(false));
    h.openSession.mockClear();
    await h.settle(h.manager.reopenMedia(false));
    // Two windows asking in turn would otherwise each be refused for ever, or take turns.
    expect(h.openSession).not.toHaveBeenCalled();
    await h.manager.end('hangup');
  });
});
