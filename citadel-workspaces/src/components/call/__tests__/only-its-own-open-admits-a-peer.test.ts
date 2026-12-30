/**
 * Only the answer to this tab's own open admits a peer's frames (P3), and a session that went
 * to another window stops admitting them.
 *
 * Admission used to be learned from ANY `MediaSessionOpened` carrying this tab's account: two
 * tabs of one account each in a call, or an answer that fell back to routing by account after a
 * leader change, and one tab rendered a peer of the other's call.
 *
 * Real: the hook, the emitter, the identity ledger. Mocked: getCurrentCid, whose fallback chain
 * reads IndexedDB (the same one mock, for the same reason, as misrouted-media-is-not-rendered).
 *
 * Controls: the same answer with a request id this tab DID issue admits the peer. Removing the
 * `isOwnOpen` line from use-inbound-media fails the first case; removing the moved branch fails
 * the last.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { renderHook } from '@testing-library/react';
import { CALL_MEDIA_MOVED, useInboundMedia } from '../use-inbound-media';
import { eventEmitter } from '@/lib/event-emitter';
import { callIdentity } from '@/lib/call/identity/call-identity';
import type { CallSession } from '@/lib/call/call-session';
import { CALL_TRACK_SCREEN } from '@/types/p2p-commands';

vi.mock('@/lib/p2p/current-cid', () => ({
  getCurrentCid: vi.fn(async (): Promise<bigint> => 7n),
}));

const US: bigint = 7n;
const PEER: bigint = 42n;

function frame(): Record<string, unknown> {
  return { MediaFrameNotification: { cid: US, peer_cid: PEER, track: 0, kind: 1, sequence: 0, timestamp: 0, flags: 1, payload: new Uint8Array([1]), request_id: null } };
}

function opened(requestId: string): Record<string, unknown> {
  return { MediaSessionOpened: { cid: US, peer_cid: PEER, unreliable: true, max_frame_bytes: 1200, binding: { peer_connection: 'aa', generation: 1n }, request_id: requestId } };
}

async function mounted(): Promise<{ acceptFrame: Mock; unmount: () => void }> {
  const acceptFrame: Mock = vi.fn();
  const ref: { current: CallSession | null } = { current: { acceptFrame, acceptGap: vi.fn() } as unknown as CallSession };
  const { unmount } = renderHook(() => useInboundMedia(ref));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  return { acceptFrame, unmount };
}

describe('a peer\'s frames', () => {
  it('are not rendered on the answer to another tab\'s open', async () => {
    const { acceptFrame, unmount } = await mounted();
    const before: number = callIdentity.counted('foreign_open');
    eventEmitter.emit('websocket-message', opened('issued-by-another-tab'));
    eventEmitter.emit('websocket-message', frame());
    expect(acceptFrame).not.toHaveBeenCalled();
    expect(callIdentity.counted('foreign_open')).toBe(before + 1);
    unmount();
  });

  it('are rendered on the answer to this tab\'s own', async () => {
    const { acceptFrame, unmount } = await mounted();
    callIdentity.issued('issued-here');
    eventEmitter.emit('websocket-message', opened('issued-here'));
    eventEmitter.emit('websocket-message', frame());
    expect(acceptFrame).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('are rendered on every track once admitted: a shared screen is not a second admission', async () => {
    const { acceptFrame, unmount } = await mounted();
    callIdentity.issued('issued-here-screen');
    eventEmitter.emit('websocket-message', opened('issued-here-screen'));
    const screen: Record<string, unknown> = frame();
    (screen.MediaFrameNotification as { track: number }).track = CALL_TRACK_SCREEN;
    eventEmitter.emit('websocket-message', screen);
    expect(acceptFrame).toHaveBeenCalledWith(PEER, expect.objectContaining({ track: CALL_TRACK_SCREEN }));
    unmount();
  });

  it('stop being rendered when the agent says the session went to another window', async () => {
    const { acceptFrame, unmount } = await mounted();
    const moved: Mock = vi.fn();
    const off: () => void = eventEmitter.on(CALL_MEDIA_MOVED, moved);
    callIdentity.issued('issued-here-2');
    eventEmitter.emit('websocket-message', opened('issued-here-2'));
    eventEmitter.emit('websocket-message', { MediaSessionClosed: { cid: US, peer_cid: PEER, reason: 'MovedToAnotherWindow', request_id: null } });
    eventEmitter.emit('websocket-message', frame());
    expect(acceptFrame).not.toHaveBeenCalled();
    expect(moved).toHaveBeenCalledWith({ peerCid: PEER });
    off();
    unmount();
  });

  it('keep being rendered after a close this tab asked for or one with no reason', async () => {
    // The hook has never revoked on an ordinary close: a late one from a timed-out attempt
    // racing a successful retry would silence a live peer.
    const { acceptFrame, unmount } = await mounted();
    callIdentity.issued('issued-here-3');
    eventEmitter.emit('websocket-message', opened('issued-here-3'));
    eventEmitter.emit('websocket-message', { MediaSessionClosed: { cid: US, peer_cid: PEER, request_id: 'x' } });
    eventEmitter.emit('websocket-message', frame());
    expect(acceptFrame).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('do not matter for hearing that another path carries the call', async () => {
    const linkRuns: Mock = vi.fn();
    const ref: { current: CallSession | null } = { current: { linkRuns } as unknown as CallSession };
    const { unmount } = renderHook(() => useInboundMedia(ref));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const moved = (cid: bigint): Record<string, unknown> => ({ PeerPathChangedNotification: { cid, peer_cid: PEER, path: 'turn', upgrading: false, request_id: null } });
    eventEmitter.emit('websocket-message', moved(US + 1n));
    expect(linkRuns).not.toHaveBeenCalled();
    eventEmitter.emit('websocket-message', moved(US));
    expect(linkRuns).toHaveBeenLastCalledWith(PEER, 'turn', [], expect.any(Number));
    for (const [id, peer] of [['issued-here-4', PEER], ['issued-here-5', PEER + 1n]] as const) {
      callIdentity.issued(id);
      const answer: Record<string, unknown> = opened(id);
      (answer.MediaSessionOpened as { peer_cid: bigint }).peer_cid = peer;
      eventEmitter.emit('websocket-message', answer);
    }
    eventEmitter.emit('websocket-message', moved(US));
    expect(linkRuns).toHaveBeenLastCalledWith(PEER, 'turn', [PEER + 1n], expect.any(Number));
    unmount();
  });
});
