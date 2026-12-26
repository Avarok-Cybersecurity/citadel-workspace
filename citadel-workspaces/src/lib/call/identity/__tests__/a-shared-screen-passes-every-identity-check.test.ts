/**
 * A screen share goes through every identity check a call has, and comes out the other side.
 *
 * A share is three things on the wire: a media-state signal saying the screen is on, frames on
 * the screen track, and annotation points. Each meets one of the checks: the signal gate, the
 * frame relay's holder check, and the stamp put on outgoing signals. This holds each of them
 * open for a participant's share, and shut for the same thing from outside the call.
 *
 * (The share's frames at the receiving tab are held by only-its-own-open-admits-a-peer, which
 * admits by peer and not by track.)
 *
 * Controls are the paired cases in each block: the same signal or frame, from a stranger or for
 * a session the sender does not hold, is refused.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { CALL_TRACK_SCREEN, type CallMediaKinds, type CallSignalPayload } from '@/types/p2p-commands';
import { deliverRelayedFrame, mayRelayAs, type MediaFrameSink, type RelayedFrame } from '@/lib/multi-instance/media-frame-relay';
import { CallIdentity } from '../call-identity';
import { stamped } from '../outgoing-stamp';
import { accept, CALL, harness, ME, PEER, ringingOut, type Harness } from './call-harness';

const SHARING: CallMediaKinds = { audio: true, video: false, screen: true };
const STRANGER: bigint = 77n;

async function inCall(): Promise<Harness> {
  const h: Harness = harness();
  await ringingOut(h);
  await h.manager.handleSignal(PEER, 'peer', accept('their-window'), ME);
  expect(h.manager.getState()?.status).toBe('active');
  return h;
}

describe('the signal that a screen is being shared', () => {
  it('turns the participant\'s screen on here', async () => {
    const h: Harness = await inCall();
    await h.manager.handleSignal(PEER, 'peer', { kind: 'CallMediaState', call_id: CALL, media: SHARING }, ME);
    expect(h.manager.getState()?.participants.get(PEER)?.media.screen).toBe(true);
    await h.manager.end('hangup');
  });

  it('does nothing from someone who is not in the call', async () => {
    const h: Harness = await inCall();
    await h.manager.handleSignal(STRANGER, 'x', { kind: 'CallMediaState', call_id: CALL, media: SHARING }, ME);
    expect(h.manager.getState()?.participants.get(PEER)?.media.screen).toBe(false);
    expect(h.manager.getState()?.participants.has(STRANGER)).toBe(false);
    await h.manager.end('hangup');
  });

  it('leaves this tab as it was built: a share names no window and no connection', () => {
    const identity: CallIdentity = new CallIdentity('this-window');
    identity.bound(PEER, { peerConnection: 'aa', generation: 1n });
    const signal: CallSignalPayload = { kind: 'CallMediaState', call_id: CALL, media: SHARING };
    expect(stamped(PEER, signal, identity)).toEqual(signal);
  });
});

describe('a point drawn on a shared screen', () => {
  const point: CallSignalPayload = { kind: 'CallAnnotate', call_id: CALL, stroke_id: 's1', author: 'peer', x: 0.3, y: 0.4 };

  it('reaches the canvas from a participant, and not from outside the call', async () => {
    const h: Harness = await inCall();
    const drawn: Mock = vi.fn();
    const off: () => void = eventEmitter.on('call:annotate', drawn);
    await h.manager.handleSignal(STRANGER, 'x', point, ME);
    expect(drawn).not.toHaveBeenCalled();
    await h.manager.handleSignal(PEER, 'peer', point, ME);
    expect(drawn).toHaveBeenCalledTimes(1);
    off();
    await h.manager.end('hangup');
  });
});

describe('a frame of a shared screen from a follower tab', () => {
  const frame: RelayedFrame = { cid: ME, peerCid: PEER, track: CALL_TRACK_SCREEN, kind: 1, timestamp: 9, flags: 1, payload: new Uint8Array([4, 2]), repeat: false };

  it('goes out on the leader\'s socket for the session its sender holds, on the screen track', () => {
    const sink: MediaFrameSink & { sendMediaFrame: Mock } = { sendMediaFrame: vi.fn() };
    deliverRelayedFrame(frame, true, sink, (cid: bigint): boolean => mayRelayAs(ME, cid));
    expect(sink.sendMediaFrame).toHaveBeenCalledWith(ME, PEER, CALL_TRACK_SCREEN, 1, 9, 1, new Uint8Array([4, 2]), false);
  });

  it('does not go out for a session the registry has its sender not holding', () => {
    const sink: MediaFrameSink & { sendMediaFrame: Mock } = { sendMediaFrame: vi.fn() };
    deliverRelayedFrame(frame, true, sink, (cid: bigint): boolean => mayRelayAs(STRANGER, cid));
    expect(sink.sendMediaFrame).not.toHaveBeenCalled();
  });
});
