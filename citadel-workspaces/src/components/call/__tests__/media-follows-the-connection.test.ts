/**
 * The call re-opens its media when ITS session is claimed on a new connection,
 * and not for anyone else's. The bus is real; the manager is a stand-in whose
 * reopenMedia is tested in lib/call/__tests__/a-call-survives-a-new-leader.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { renderHook } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED } from '@/lib/multi-instance/claim-relay';
import { useMediaFollowsTheConnection } from '../use-media-follows-the-connection';
import { refusalFor } from '../media-refusal';
import type { CallManager } from '@/lib/call/call-manager';

describe('a session claimed on a new connection', () => {
  it('re-opens the call\'s media when it is this tab\'s session, only then', () => {
    const reopenMedia: Mock = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useMediaFollowsTheConnection(11n, { current: { reopenMedia } as unknown as CallManager }));
    eventEmitter.emit(SESSION_CLAIMED, { cid: 99n, relayed: true });
    expect(reopenMedia).not.toHaveBeenCalled();
    eventEmitter.emit(SESSION_CLAIMED, { cid: 11n, relayed: true });
    expect(reopenMedia).toHaveBeenCalledTimes(1);
  });
});

describe('a frame the agent refused', () => {
  const failed = (cid: bigint, peer: bigint): Record<string, unknown> => ({
    MediaSessionFailed: { cid, peer_cid: peer, message: 'no media session with this peer; open one before sending frames', refusal: null, request_id: 'r-1' },
  });

  it('reaches the manager with the peer and the agent\'s words when it is this tab\'s session, only then', async () => {
    const mediaRefused: Mock = vi.fn().mockResolvedValue(undefined);
    const { unmount } = renderHook(() => useMediaFollowsTheConnection(11n, { current: { mediaRefused } as unknown as CallManager }));
    eventEmitter.emit('websocket-message', failed(99n, 2n));
    eventEmitter.emit('websocket-message', { MediaSessionOpened: { cid: 11n, peer_cid: 2n } });
    // Past the load of the reader, which another session's refusal also starts.
    await import('../media-refusal');
    await Promise.resolve();
    expect(mediaRefused).not.toHaveBeenCalled();
    eventEmitter.emit('websocket-message', failed(11n, 2n));
    await vi.waitFor((): void => expect(mediaRefused.mock.calls).toEqual([[2n, 'no media session with this peer; open one before sending frames']]));
    unmount();
    eventEmitter.emit('websocket-message', failed(11n, 2n));
    await Promise.resolve();
    await Promise.resolve();
    expect(mediaRefused).toHaveBeenCalledTimes(1);
  });

  it('is read from the wire shape, and nothing else is', () => {
    expect(refusalFor(failed(11n, 2n), 11n)?.peer).toBe(2n);
    expect(refusalFor({ MediaSessionFailed: { cid: 11n, message: 'no peer named' } }, 11n)).toBeNull();
    expect(refusalFor({ MediaSessionFailed: null }, 11n)).toBeNull();
  });
});
