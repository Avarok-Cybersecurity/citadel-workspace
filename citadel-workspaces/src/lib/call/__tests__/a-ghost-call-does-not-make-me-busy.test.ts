/**
 * "On another call" only for a call that is alive.
 *
 * Seen live: after a call ended, the peer called again and was told the owner was on
 * another call. The owner's tab still held the old call: its end never arrived (the
 * network was down, or the leader tab that carried it closed), so every later invite was
 * declined as busy until a reload. The manager is real; the transport records what is sent
 * and the clock is the test's, so "no sign of life for a while" needs no waiting.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CallManager, MEDIA_WIRE_VERSION } from '../call-manager';
import { CALL_HEARTBEAT_TIMEOUT_MS } from '../call-constants';
import type { CallTransport } from '../call-transport';
import type { CallCodecCapabilities, CallMediaKinds, CallSignalPayload } from '@/types/p2p-commands';
import { NO_CALL_HEALTH, NO_INCOMPATIBLE_NOTICE } from './no-call-health';
import type { DeclinedInvite } from '../call-manager-internals';

const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
const BOB: bigint = 2n;
const CAROL: bigint = 3n;

interface World {
  manager: CallManager;
  sendSignal: Mock;
  closeSession: Mock;
  busyNotices: DeclinedInvite[];
  advance: (ms: number) => void;
  sentTo: (cid: bigint) => CallSignalPayload[];
}

function world(): World {
  let clock: number = 1_000;
  const sendSignal: Mock = vi.fn().mockResolvedValue(undefined);
  const closeSession: Mock = vi.fn().mockResolvedValue(undefined);
  const busyNotices: DeclinedInvite[] = [];
  const transport: CallTransport = {
    openSession: vi.fn().mockResolvedValue(undefined), closeSession, sendFrame: vi.fn(), sendSignal,
  } as unknown as CallTransport;
  const manager: CallManager = new CallManager({
    health: NO_CALL_HEALTH,
    transport,
    selfCid: 1n,
    capabilities: CAPS,
    now: (): number => clock,
    // Timers never fire here: the case under test is exactly the one where the liveness
    // timer did not get to end the call (a sleeping or closed tab).
    schedule: (): (() => void) => (): void => undefined,
    onStateChanged: (): void => undefined,
    onKeyframeRequested: (): void => undefined,
    resolvePeerName: (cid: bigint): string => `peer-${cid}`,
    onDeclinedWhileBusy: (declined: DeclinedInvite): void => { busyNotices.push(declined); },
    onIncompatibleInvite: NO_INCOMPATIBLE_NOTICE,
  });
  return {
    manager, sendSignal, closeSession, busyNotices,
    advance: (ms: number): void => { clock += ms; },
    sentTo: (cid: bigint): CallSignalPayload[] => sendSignal.mock.calls.filter((c) => c[0] === cid).map((c) => c[1] as CallSignalPayload),
  };
}

function invite(callId: string): Extract<CallSignalPayload, { kind: 'CallInvite' }> {
  return { kind: 'CallInvite', call_id: callId, media: AUDIO, codecs: CAPS, media_wire_version: MEDIA_WIRE_VERSION };
}

async function inCallWithBob(w: World): Promise<void> {
  await w.manager.handleSignal(BOB, 'bob', invite('first'));
  await w.manager.accept(AUDIO, null);
  w.sendSignal.mockClear();
}

function declinedAsBusy(w: World, cid: bigint): boolean {
  return w.sentTo(cid).some((s: CallSignalPayload): boolean => s.kind === 'CallDecline' && s.reason === 'busy');
}

describe('a call that has ended, or only looks held', () => {
  it('takes a new call straight after the last one ended', async () => {
    const w: World = world();
    await inCallWithBob(w);
    await w.manager.handleSignal(BOB, 'bob', { kind: 'CallEnd', call_id: 'first', reason: 'hangup' });
    await w.manager.handleSignal(BOB, 'bob', invite('second'));
    expect(declinedAsBusy(w, BOB)).toBe(false);
    expect(w.manager.getState()).toMatchObject({ callId: 'second', status: 'ringing-in' });
  });

  it('takes a new call from the same peer whose hang-up never arrived', async () => {
    const w: World = world();
    await inCallWithBob(w);
    w.advance(1_000);
    await w.manager.handleSignal(BOB, 'bob', invite('second'));
    expect(declinedAsBusy(w, BOB)).toBe(false);
    expect(w.manager.getState()).toMatchObject({ callId: 'second', status: 'ringing-in' });
    expect(w.closeSession).toHaveBeenCalledWith(BOB);
  });

  it('ends a held call nobody has been heard on, and takes the new one', async () => {
    const w: World = world();
    await inCallWithBob(w);
    w.advance(CALL_HEARTBEAT_TIMEOUT_MS + 1_000);
    await w.manager.handleSignal(CAROL, 'carol', invite('second'));
    expect(declinedAsBusy(w, CAROL)).toBe(false);
    expect(w.sentTo(BOB)).toContainEqual({ kind: 'CallEnd', call_id: 'first', reason: 'hangup' });
    expect(w.manager.getState()).toMatchObject({ callId: 'second', status: 'ringing-in' });
  });

  it('is busy, and says who called, while the held call is alive', async () => {
    const w: World = world();
    await inCallWithBob(w);
    w.advance(CALL_HEARTBEAT_TIMEOUT_MS - 5_000);
    await w.manager.handleSignal(BOB, 'bob', { kind: 'CallHeartbeat', call_id: 'first' });
    w.advance(5_000);
    await w.manager.handleSignal(CAROL, 'carol', invite('second'));
    expect(declinedAsBusy(w, CAROL)).toBe(true);
    // Who called and how, so the notice can call them back (busy-notice.ts).
    expect(w.busyNotices).toEqual([{ caller: { cid: CAROL, username: 'carol' }, video: false, direct: true }]);
    expect(w.manager.getState()).toMatchObject({ callId: 'first' });
  });
});
