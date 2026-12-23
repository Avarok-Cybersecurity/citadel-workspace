/**
 * A call whose frames the agent refuses.
 *
 * The agent drops a call's media session when the link under it is ended and dialled again, and
 * from then on answers every frame with MediaSessionFailed. Nothing read that answer: the call
 * stayed up, counted fifty frames a second as sent, and nobody heard them. A refusal is now
 * counted and that peer's session opened again -- once, not once per refused frame, and never for
 * a failure that answers an open.
 *
 * Real: the CallManager, reducer, retry policy and session lifecycle. Mocked: the transport (the
 * socket), the clock, and the health port, which is the counter under assertion.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CallManager } from '../call-manager';
import { DIRECT_CALL, type CallState } from '../call-state';
import { LOST_MEDIA_SESSION, SEND_REOPEN_GAP_MS } from '../send-refusal';
import type { CallTransport } from '../call-transport';
import type { CallCodecCapabilities, CallMediaKinds, CallSignalPayload } from '@/types/p2p-commands';
import { NO_BUSY_NOTICE, NO_CALL_HEALTH, NO_INCOMPATIBLE_NOTICE } from './no-call-health';

const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
const REFUSAL: string = 'no media session with this peer; open one before sending frames';

interface Harness {
  manager: CallManager;
  openSession: Mock;
  sendSignal: Mock;
  sendRefused: Mock;
  sessionOpened: Mock;
  clock: { now: number };
  settle: (work: Promise<void>) => Promise<void>;
}

function harness(): Harness {
  const openSession: Mock = vi.fn().mockResolvedValue(undefined);
  const sendSignal: Mock = vi.fn().mockResolvedValue(undefined);
  const sendRefused: Mock = vi.fn();
  const sessionOpened: Mock = vi.fn();
  const clock: { now: number } = { now: 0 };
  const timers: Array<() => void> = [];
  const transport: CallTransport = { openSession, closeSession: vi.fn().mockResolvedValue(undefined), sendFrame: vi.fn(), sendSignal };
  const manager: CallManager = new CallManager({
    health: { ...NO_CALL_HEALTH, sendRefused, sessionOpened }, onDeclinedWhileBusy: NO_BUSY_NOTICE, onIncompatibleInvite: NO_INCOMPATIBLE_NOTICE,
    transport, selfCid: 1n, capabilities: CAPS, now: () => clock.now,
    schedule: (fn) => { timers.push(fn); return (): void => undefined; },
    onStateChanged: () => undefined, resolvePeerName: (cid: bigint) => `peer-${cid}`, onKeyframeRequested: () => undefined,
  });
  return {
    manager, openSession, sendSignal, sendRefused, sessionOpened, clock,
    settle: async (work: Promise<void>): Promise<void> => {
      let done: boolean = false;
      void work.finally((): void => { done = true; });
      for (let round: number = 0; round < 50 && !done; round += 1) {
        await new Promise<void>((r) => setTimeout(r, 0));
        for (const fn of timers.splice(0)) fn();
      }
      await work;
    },
  };
}

async function inCallWith(h: Harness, peers: bigint[]): Promise<void> {
  await h.manager.start('c1', peers.map((cid) => ({ cid, username: `peer-${cid}` })), AUDIO, peers.length > 1 ? { kind: 'group', roomId: 'g1' } : DIRECT_CALL, null);
  for (const cid of peers) {
    await h.manager.handleSignal(cid, `peer-${cid}`, { kind: 'CallAccept', call_id: 'c1', codecs: CAPS, media: AUDIO });
  }
  expect(h.manager.getState()?.status).toBe('active');
  h.openSession.mockClear();
  h.sendSignal.mockClear();
  h.sessionOpened.mockClear();
}

describe('a call whose frames the agent refuses', () => {
  it('counts the refusal and opens that peer\'s session again', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n]);
    await h.settle(h.manager.mediaRefused(2n, REFUSAL));

    expect(h.sendRefused).toHaveBeenCalledWith(2n, REFUSAL);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    // Its own session again: nothing is taken from a window that holds it.
    expect(h.openSession).toHaveBeenCalledWith(2n, expect.objectContaining({ takeOver: false }));
    expect(h.sessionOpened).toHaveBeenCalledWith(2n);
    expect(h.manager.getState()?.status).toBe('active');
  });

  it('opens it once for a burst of refused frames, and again only after the gap', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n]);
    // Fifty a second: every one counted, one open between them.
    for (let frame: number = 0; frame < 50; frame += 1) {
      await h.settle(h.manager.mediaRefused(2n, REFUSAL));
      h.clock.now += 20;
    }
    expect(h.sendRefused).toHaveBeenCalledTimes(50);
    expect(h.openSession).toHaveBeenCalledTimes(1);

    h.clock.now += SEND_REOPEN_GAP_MS;
    await h.settle(h.manager.mediaRefused(2n, REFUSAL));
    expect(h.openSession).toHaveBeenCalledTimes(2);
  });

  it('leaves the other legs of a group call alone', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n, 3n]);
    await h.settle(h.manager.mediaRefused(3n, REFUSAL));
    expect(h.openSession.mock.calls.map((call: unknown[]): unknown => call[0])).toEqual([3n]);
  });

  it('does not take the failure of an open under way for a refused frame', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n]);
    let release: () => void = (): void => undefined;
    h.openSession.mockImplementation((): Promise<void> => new Promise<void>((resolve) => { release = resolve; }));
    const reopening: Promise<void> = h.manager.mediaRefused(2n, REFUSAL);
    // The open is in the air: whatever the agent says about this peer now answers it.
    h.clock.now += SEND_REOPEN_GAP_MS * 2;
    await h.manager.mediaRefused(2n, 'a media open or teardown is already in progress with this peer; retry shortly');
    expect(h.sendRefused).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    release();
    await h.settle(reopening);
  });

  it('ignores a failure about a peer it holds no session with', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n]);
    await h.manager.mediaRefused(9n, REFUSAL);
    expect(h.sendRefused).not.toHaveBeenCalled();
    expect(h.openSession).not.toHaveBeenCalled();
  });

  it('fails a 1:1 call whose session cannot be opened again, says why, and tells the peer', async () => {
    const h: Harness = harness();
    await inCallWith(h, [2n]);
    h.openSession.mockRejectedValue(new Error('no peer connection to this device'));
    await h.settle(h.manager.mediaRefused(2n, REFUSAL));

    const state: CallState | null = h.manager.getState();
    expect(state?.status).toBe('failed');
    expect(state?.reason).toBe(LOST_MEDIA_SESSION);
    const ends: unknown[][] = h.sendSignal.mock.calls.filter((c) => (c[1] as CallSignalPayload).kind === 'CallEnd');
    expect(ends).toEqual([[2n, { kind: 'CallEnd', call_id: 'c1', reason: 'error' }]]);
  });
});
