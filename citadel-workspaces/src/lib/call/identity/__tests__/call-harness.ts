/**
 * A real CallManager over a transport that records, for the identity tests.
 *
 * Real: the manager, reducer, signal handling, session lifecycle and the identity rules.
 * Stood in: the transport (the socket) and the clock's timers, as every call-manager test does.
 */
import { vi, type Mock } from 'vitest';
import { CallManager } from '../../call-manager';
import { DIRECT_CALL } from '../../call-state';
import type { CallTransport } from '../../call-transport';
import type { LinkVerdict } from '../../congestion';
import type { CallCodecCapabilities, CallMediaKinds, CallSignalPayload } from '@/types/p2p-commands';
import { MEDIA_WIRE_VERSION } from '../../call-constants';
import { NO_BUSY_NOTICE, NO_CALL_HEALTH } from '../../__tests__/no-call-health';

export const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
export const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
export const ME: bigint = 1n;
export const PEER: bigint = 2n;
export const CALL: string = 'c1';

export interface Harness {
  manager: CallManager;
  openSession: Mock;
  sendSignal: Mock;
  keyframes: Mock;
  links: Mock;
  /** Signals of `kind` sent so far, with whom they went to. */
  sent: (kind: CallSignalPayload['kind']) => Array<[bigint, CallSignalPayload]>;
}

export function harness(): Harness {
  const openSession: Mock = vi.fn().mockResolvedValue(undefined);
  const sendSignal: Mock = vi.fn().mockResolvedValue(undefined);
  const keyframes: Mock = vi.fn();
  const links: Mock = vi.fn();
  const transport: CallTransport = { openSession, closeSession: vi.fn().mockResolvedValue(undefined), sendFrame: vi.fn(), sendSignal };
  const manager: CallManager = new CallManager({
    health: NO_CALL_HEALTH, onDeclinedWhileBusy: NO_BUSY_NOTICE,
    transport, selfCid: ME, capabilities: CAPS, now: () => 0,
    schedule: () => (): void => undefined,
    onStateChanged: () => undefined, resolvePeerName: (cid: bigint) => `peer-${cid}`,
    onKeyframeRequested: keyframes, onLinkReported: (verdict: LinkVerdict): void => { links(verdict); },
  });
  return {
    manager, openSession, sendSignal, keyframes, links,
    sent: (kind) => sendSignal.mock.calls.filter((c) => (c[1] as CallSignalPayload).kind === kind) as Array<[bigint, CallSignalPayload]>,
  };
}

/** This tab placed a call to PEER and it is ringing there. */
export async function ringingOut(h: Harness): Promise<void> {
  await h.manager.start(CALL, [{ cid: PEER, username: 'peer' }], AUDIO, DIRECT_CALL, null);
}

/** PEER's invite, addressed to `to`. */
export async function invited(h: Harness, to: bigint | undefined): Promise<void> {
  await h.manager.handleSignal(PEER, 'peer', { kind: 'CallInvite', call_id: CALL, media: AUDIO, codecs: CAPS, media_wire_version: MEDIA_WIRE_VERSION }, to);
}

export function accept(window?: string): CallSignalPayload {
  const base: CallSignalPayload = { kind: 'CallAccept', call_id: CALL, codecs: CAPS, media: AUDIO };
  return window === undefined ? base : { ...base, window };
}
