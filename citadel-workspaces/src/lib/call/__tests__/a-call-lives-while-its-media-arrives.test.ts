/**
 * A call lives while its media arrives.
 *
 * Presence was counted from signals alone, so a call whose sound and picture were flowing ended
 * after 20 s when the road its signals take was away. These drive the real manager, liveness and
 * counters on an injected clock; only the transport is a stand-in, because a socket is what the
 * layer below it is.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CallManager } from '../call-manager';
import { CALL_HEARTBEAT_TIMEOUT_MS, MEDIA_WIRE_VERSION } from '../call-constants';
import { CallHealth, type CallHealthDeps } from '../call-health';
import type { CallTransport } from '../call-transport';
import { CALL_KIND_AUDIO, type CallCodecCapabilities, type CallMediaKinds, type CallSignalPayload } from '@/types/p2p-commands';
import { DIRECT_CALL } from '../call-state';
import { NO_BUSY_NOTICE, NO_INCOMPATIBLE_NOTICE } from './no-call-health';

const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
const BOB: bigint = 2n;
const CAROL: bigint = 3n;
const STEP_MS: number = 1_000;

interface World {
  manager: CallManager;
  sendSignal: Mock;
  /** Time passes; with `from`, those peers' sound arrives each second of it. */
  pass: (ms: number, from: readonly bigint[]) => Promise<void>;
}

function world(): World {
  let now: number = 0;
  let timers: Array<{ at: number; fn: () => void }> = [];
  const health: CallHealth = new CallHealth({ now: () => now, playbackOf: () => 'none' } as unknown as CallHealthDeps);
  const sendSignal: Mock = vi.fn().mockResolvedValue(undefined);
  const transport: CallTransport = {
    openSession: vi.fn().mockResolvedValue(undefined), closeSession: vi.fn().mockResolvedValue(undefined), sendFrame: vi.fn(), sendSignal,
  } as unknown as CallTransport;
  const manager: CallManager = new CallManager({
    health: health.port(), onDeclinedWhileBusy: NO_BUSY_NOTICE, onIncompatibleInvite: NO_INCOMPATIBLE_NOTICE,
    transport, selfCid: 1n, capabilities: CAPS, now: () => now,
    schedule: (fn, delayMs) => {
      const timer: { at: number; fn: () => void } = { at: now + delayMs, fn };
      timers.push(timer);
      return () => { timers = timers.filter((t) => t !== timer); };
    },
    onStateChanged: () => undefined, onKeyframeRequested: () => undefined,
    resolvePeerName: (cid: bigint) => `peer-${cid}`,
  });
  const pass = async (ms: number, from: readonly bigint[]): Promise<void> => {
    for (const until: number = now + ms; now < until;) {
      now += STEP_MS;
      for (const peer of from) health.stats.frameReceived(peer, CALL_KIND_AUDIO, now);
      const due: Array<{ at: number; fn: () => void }> = timers.filter((t) => t.at <= now);
      timers = timers.filter((t) => t.at > now);
      for (const timer of due) timer.fn();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  return { manager, sendSignal, pass };
}

async function callWith(w: World, callId: string, peers: readonly bigint[]): Promise<void> {
  await w.manager.start(callId, peers.map((cid) => ({ cid, username: `peer-${cid}` })), AUDIO,
    peers.length === 1 ? DIRECT_CALL : { kind: 'group', roomId: 'room-1' }, null);
  for (const cid of peers) await w.manager.handleSignal(cid, `peer-${cid}`, { kind: 'CallAccept', call_id: callId, codecs: CAPS, media: AUDIO });
  expect(w.manager.getState()?.status).toBe('active');
}

describe('a call lives while its media arrives', () => {
  it('stays up for 60 s of sound with no signal at all', async () => {
    const w: World = world();
    await callWith(w, 'c1', [BOB]);
    await w.pass(60_000, [BOB]);
    expect(w.manager.getState()?.status).toBe('active');
  });

  it('ends once the sound has been away as long as the signals', async () => {
    const w: World = world();
    await callWith(w, 'c1', [BOB]);
    await w.pass(60_000, [BOB]);
    await w.pass(CALL_HEARTBEAT_TIMEOUT_MS - 5_000, []);
    expect(w.manager.getState()?.status).toBe('active');
    await w.pass(5_000, []);
    expect(w.manager.getState()?.status).toBe('ended');
  });

  it('ends at once when the contact hangs up, whatever still arrives', async () => {
    const w: World = world();
    await callWith(w, 'c1', [BOB]);
    await w.pass(30_000, [BOB]);
    await w.manager.handleSignal(BOB, 'bob', { kind: 'CallEnd', call_id: 'c1', reason: 'hangup' });
    expect(w.manager.getState()?.status).toBe('ended');
    await w.pass(5_000, [BOB]);
    expect(w.manager.getState()?.status).toBe('ended');
  });

  it('one person speaking keeps nobody else in a group call', async () => {
    const w: World = world();
    await callWith(w, 'c1', [BOB, CAROL]);
    await w.pass(30_000, [CAROL]);
    expect(w.manager.getState()?.participants.get(BOB)?.status).toBe('left');
    expect(w.manager.getState()?.participants.get(CAROL)?.status).toBe('active');
  });

  it('is busy to a second caller while only sound proves the call alive', async () => {
    const w: World = world();
    await callWith(w, 'c1', [BOB]);
    await w.pass(40_000, [BOB]);
    w.sendSignal.mockClear();
    const invite: CallSignalPayload = { kind: 'CallInvite', call_id: 'c2', media: AUDIO, codecs: CAPS, media_wire_version: MEDIA_WIRE_VERSION };
    await w.manager.handleSignal(CAROL, 'carol', invite);
    expect(w.sendSignal).toHaveBeenCalledWith(CAROL, { kind: 'CallDecline', call_id: 'c2', reason: 'busy' });
    expect(w.manager.getState()?.callId).toBe('c1');
  });

  it('gives a later call its own clocks: nothing of the last one shortens or lengthens it', async () => {
    const w: World = world();
    await w.manager.start('c1', [BOB, CAROL].map((cid) => ({ cid, username: `peer-${cid}` })), AUDIO, { kind: 'group', roomId: 'room-1' }, null);
    await w.manager.handleSignal(BOB, 'bob', { kind: 'CallAccept', call_id: 'c1', codecs: CAPS, media: AUDIO });
    // Carol never answered the first call.
    await w.pass(10_000, [BOB]);
    await w.manager.end('hangup');
    await w.pass(60_000, []);
    await w.manager.start('c2', [BOB, CAROL].map((cid) => ({ cid, username: `peer-${cid}` })), AUDIO, { kind: 'group', roomId: 'room-1' }, null);
    await w.manager.handleSignal(BOB, 'bob', { kind: 'CallAccept', call_id: 'c2', codecs: CAPS, media: AUDIO });
    await w.pass(10_000, [BOB]);
    expect(w.manager.getState()?.participants.get(CAROL)?.status).toBe('invited');
    // Bob is quiet from here: his 20 s count from this call's own last frame.
    await w.pass(CALL_HEARTBEAT_TIMEOUT_MS, []);
    expect(w.manager.getState()?.participants.get(BOB)?.status).toBe('left');
  });
});
