/**
 * The leader puts a follower's frame on its socket only for a session that follower holds (P5).
 *
 * The leader's socket serves every session in the browser, and a relayed frame names the one it
 * goes out as. The leader sent whatever it was handed: a tab holding one account could put
 * frames into a call of another account open in a third tab.
 *
 * Refused only on a contradiction. The registry trails a tab that has just signed in and a
 * leader that has just been elected, and a call's sound must not wait for it: the controls are
 * the tab the registry has holding that session, holding none yet, and not known at all.
 * Removing the `senderHolds` line from deliverRelayedFrame fails the first two cases.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { deliverRelayedFrame, installMediaFrameRelay, mayRelayAs, MEDIA_FRAME_OUT, RELAY_REFUSED, type MediaFrameSink, type RelayedFrame } from '../media-frame-relay';
import { eventEmitter } from '@/lib/event-emitter';

const frame: RelayedFrame = { cid: 11n, peerCid: 22n, track: 1, kind: 0, timestamp: 5, flags: 0, payload: new Uint8Array([1]), repeat: false };

function sink(): MediaFrameSink & { sendMediaFrame: Mock } {
  return { sendMediaFrame: vi.fn() };
}

/** A leader whose registry has tab 'follower' holding `registered`. */
function leaderHearing(registered: bigint | null | undefined): Mock {
  const s: ReturnType<typeof sink> = sink();
  let handler: (relayed: unknown) => void = (): void => undefined;
  installMediaFrameRelay({
    on: (event: string, h: (p: unknown) => void): void => { if (event === MEDIA_FRAME_OUT) handler = h; },
    isLeader: (): boolean => true,
    sink: (): MediaFrameSink => s,
    sessionOf: (tab: string): bigint | null | undefined => (tab === 'follower' ? registered : undefined),
  });
  handler({ sender: 'follower', payload: frame });
  return s.sendMediaFrame;
}

describe('a relayed frame', () => {
  it('is not sent for a session the registry has its sender not holding', () => {
    const said: Mock = vi.fn();
    const off: () => void = eventEmitter.on(RELAY_REFUSED, said);
    expect(leaderHearing(99n)).not.toHaveBeenCalled();
    // Said for the call code to count (use-inbound-media.ts): this module loads with the landing page.
    expect(said).toHaveBeenCalledTimes(1);
    off();
  });

  it('is not sent when whoever vouches for the sender says no', () => {
    const s: ReturnType<typeof sink> = sink();
    deliverRelayedFrame(frame, true, s, (): boolean => false);
    expect(s.sendMediaFrame).not.toHaveBeenCalled();
  });

  it('is sent for the session its sender holds', () => {
    expect(leaderHearing(11n)).toHaveBeenCalledTimes(1);
  });

  it('is sent while the registry has not caught up with the sender', () => {
    expect(leaderHearing(null)).toHaveBeenCalledTimes(1);
    expect(leaderHearing(undefined)).toHaveBeenCalledTimes(1);
  });

  it('is refused on a contradiction and nothing less', () => {
    expect(mayRelayAs(11n, 11n)).toBe(true);
    expect(mayRelayAs(null, 11n)).toBe(true);
    expect(mayRelayAs(undefined, 11n)).toBe(true);
    expect(mayRelayAs(12n, 11n)).toBe(false);
  });
});
