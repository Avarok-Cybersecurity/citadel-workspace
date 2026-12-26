/**
 * The sender-side quality ladder only moves if something feeds it.
 *
 * Nothing did. `applyQualityReport` had no production caller, so congestion sat
 * at rung 0 for the life of every call: the encoder was configured once at full
 * quality and never reconfigured, and four of the five ladder rungs were
 * unreachable. The adaptation was written, tested in isolation, and never ran.
 *
 * These drive the real wiring — manager, signal handling, liveness binding —
 * to prove the loop closes in both directions.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { CallManager } from '../call-manager';
import type { CallTransport } from '../call-transport';
import type { CallCodecCapabilities, CallMediaKinds, CallSignalPayload } from '@/types/p2p-commands';
import { DIRECT_CALL } from '../call-state';
import type { LinkVerdict } from '../congestion';
import type { WireFrame } from '../frame-codec';
import { NO_BUSY_NOTICE, NO_CALL_HEALTH, NO_INCOMPATIBLE_NOTICE } from './no-call-health';

const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
const BOB: bigint = 2n;

type Link = 'good' | 'fair' | 'poor' | 'lost';

function harness(observed?: (cid: bigint) => Link | undefined): { manager: CallManager; transport: { openSession: Mock; closeSession: Mock; sendFrame: Mock; sendSignal: Mock; }; reported: LinkVerdict[]; tick: () => void; heartbeats: () => { kind: "CallHeartbeat"; call_id: string; link?: "good" | "fair" | "poor" | "lost"; }[]; active: () => Promise<void>; } {
  const timers: Array<() => void> = [];
  const reported: LinkVerdict[] = [];
  const transport: { openSession: Mock; closeSession: Mock; sendFrame: Mock; sendSignal: Mock } = {
    openSession: vi.fn().mockResolvedValue(undefined),
    closeSession: vi.fn().mockResolvedValue(undefined),
    sendFrame: vi.fn(),
    sendSignal: vi.fn().mockResolvedValue(undefined),
  };
  const manager: CallManager = new CallManager({
    health: NO_CALL_HEALTH, onDeclinedWhileBusy: NO_BUSY_NOTICE, onIncompatibleInvite: NO_INCOMPATIBLE_NOTICE,
    transport: transport as unknown as CallTransport,
    selfCid: 1n,
    capabilities: CAPS,
    now: () => 0,
    schedule: (fn) => {
      timers.push(fn);
      return () => undefined;
    },
    onStateChanged: () => undefined,
    resolvePeerName: (cid: bigint) => `peer-${cid}`,
    onKeyframeRequested: () => undefined,
    observedLink: observed,
    onLinkReported: (verdict) => reported.push(verdict),
  });
  return {
    manager,
    transport,
    reported,
    tick: (): void => timers.splice(0).forEach((fn): void => fn()),
    heartbeats: (): { kind: "CallHeartbeat"; call_id: string; link?: "good" | "fair" | "poor" | "lost"; }[] =>
      transport.sendSignal.mock.calls
        .map((c) => c[1] as CallSignalPayload)
        .filter((s) => s.kind === 'CallHeartbeat'),
    active: async (): Promise<void> => {
      await manager.start('c1', [{ cid: BOB, username: 'bob' }], AUDIO, DIRECT_CALL, null);
      await manager.handleSignal(BOB, 'bob', {
        kind: 'CallAccept',
        call_id: 'c1',
        codecs: CAPS,
        media: AUDIO,
      });
    },
  };
}

describe('quality feedback, outbound', () => {
  it('tells a peer how their stream is reaching us', async () => {
    const h: ReturnType<typeof harness> = harness((): "poor" => 'poor');
    await h.active();
    h.tick();

    const beat: { kind: "CallHeartbeat"; call_id: string; link?: "good" | "fair" | "poor" | "lost"; } = h.heartbeats()[0];
    expect(beat).toBeDefined();
    expect(beat).toMatchObject({ kind: 'CallHeartbeat', link: 'poor' });
  });

  it('says nothing when it has not seen enough media to judge', async () => {
    // Absence of evidence must not read as a healthy link, or a call would
    // report 'good' before a single frame had arrived.
    const h: ReturnType<typeof harness> = harness((): undefined => undefined);
    await h.active();
    h.tick();

    const beat: { kind: "CallHeartbeat"; call_id: string; link?: "good" | "fair" | "poor" | "lost"; } = h.heartbeats()[0];
    expect(beat).toMatchObject({ kind: 'CallHeartbeat' });
    // Asserted as absent, not merely 'not good': the key must not reach the
    // wire at all, and `not.toHaveProperty('link', 'good')` would pass just as
    // happily on an explicit undefined.
    expect('link' in beat).toBe(false);
  });
});

describe('quality feedback, inbound', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => {
    h = harness();
  });

  const beat = (link: Link): Promise<void> =>
    h.manager.handleSignal(BOB, 'bob', { kind: 'CallHeartbeat', call_id: 'c1', link });
  const frame: WireFrame = { track: 1, kind: 1, timestamp: 0, flags: 1, payload: new Uint8Array(1) };
  const repeated = (): unknown => {
    h.manager.sendFrame(frame);
    return h.transport.sendFrame.mock.lastCall?.[2];
  };

  it('has the agent repeat audio to a peer whose link loses frames', async () => {
    await h.active();
    expect(repeated()).toBe(false);
    await beat('fair');
    expect(repeated()).toBe(true);
    expect(h.reported).toEqual(['holding']);
    // With the copies it arrives whole, which is not a reason to stop them.
    await beat('good');
    expect(repeated()).toBe(true);
  });

  it('makes the picture smaller when much is missing', async () => {
    await h.active();
    await beat('poor');
    expect(h.reported).toEqual(['struggling']);
  });

  it('ignores a heartbeat from a peer that carries no verdict', async () => {
    // Wire compatibility: a peer predating this field sends a bare heartbeat,
    // and the sender must hold its current rung rather than treat the missing
    // field as a clean link and climb.
    await h.active();
    await h.manager.handleSignal(BOB, 'bob', { kind: 'CallHeartbeat', call_id: 'c1' });

    expect(h.reported).toEqual([]);
  });
});
