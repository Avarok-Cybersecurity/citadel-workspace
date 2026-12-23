/**
 * A person who leaves the microphone prompt open, as caller and as callee.
 *
 * Asked after a call in which both ends sent sound and neither received any: could a media
 * session be opened, or frames be sent, before the microphone was allowed, and the open then be
 * lost? It cannot, and these hold the order that says so:
 *
 *  - nothing is announced and no media session is opened until capture has resolved (the
 *    provider awaits it before `start` and before `accept`; start-call.ts, CallProvider.accept);
 *  - a frame leaves only for a peer whose media session the agent has confirmed, so there is no
 *    placeholder stream that runs ahead of the session;
 *  - a callee who allows the microphone after the caller has given up opens nothing.
 *
 * Real: the CallManager, reducer and session lifecycle. Mocked: the transport (the socket). The
 * prompt is a promise the test resolves when it chooses, standing where capture is awaited.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CallManager, MEDIA_WIRE_VERSION } from '../call-manager';
import { DIRECT_CALL } from '../call-state';
import type { CallTransport } from '../call-transport';
import type { WireFrame } from '../frame-codec';
import type { CallCodecCapabilities, CallMediaKinds, CallSignalPayload } from '@/types/p2p-commands';
import { CALL_KIND_AUDIO, CALL_TRACK_AUDIO } from '@/types/p2p-commands';
import { NO_BUSY_NOTICE, NO_CALL_HEALTH, NO_INCOMPATIBLE_NOTICE } from './no-call-health';

const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };
const CAPS: CallCodecCapabilities = { audio: ['opus'], video: [] };
const FRAME: WireFrame = { track: CALL_TRACK_AUDIO, kind: CALL_KIND_AUDIO, timestamp: 0, flags: 1, payload: new Uint8Array([1]) };
const PEER: bigint = 2n;

interface Harness { manager: CallManager; openSession: Mock; sendSignal: Mock; sendFrame: Mock; kinds: () => string[] }

function harness(): Harness {
  const openSession: Mock = vi.fn().mockResolvedValue(undefined);
  const sendSignal: Mock = vi.fn().mockResolvedValue(undefined);
  const sendFrame: Mock = vi.fn();
  const transport: CallTransport = { openSession, closeSession: vi.fn().mockResolvedValue(undefined), sendFrame, sendSignal };
  const manager: CallManager = new CallManager({
    health: NO_CALL_HEALTH, onDeclinedWhileBusy: NO_BUSY_NOTICE, onIncompatibleInvite: NO_INCOMPATIBLE_NOTICE,
    transport, selfCid: 1n, capabilities: CAPS, now: () => 0,
    schedule: () => (): void => undefined,
    onStateChanged: () => undefined, resolvePeerName: (cid: bigint) => `peer-${cid}`, onKeyframeRequested: () => undefined,
  });
  return { manager, openSession, sendSignal, sendFrame, kinds: () => sendSignal.mock.calls.map((c) => (c[1] as CallSignalPayload).kind) };
}

/** The microphone prompt: capture resolves only when the person answers it. */
function prompt(): { capture: Promise<CallMediaKinds>; allow: () => void } {
  let allow: () => void = (): void => undefined;
  const capture: Promise<CallMediaKinds> = new Promise<CallMediaKinds>((resolve) => { allow = (): void => resolve(AUDIO); });
  return { capture, allow };
}

const invite: CallSignalPayload = { kind: 'CallInvite', call_id: 'c1', media: AUDIO, codecs: CAPS, media_wire_version: MEDIA_WIRE_VERSION } as CallSignalPayload;
const accept: CallSignalPayload = { kind: 'CallAccept', call_id: 'c1', codecs: CAPS, media: AUDIO } as CallSignalPayload;

describe('a caller who leaves the microphone prompt open', () => {
  it('rings nobody, opens nothing and sends nothing until it is allowed; then the call carries sound', async () => {
    const h: Harness = harness();
    const { capture, allow } = prompt();
    // As the provider does: capture first, the invite only once it has resolved.
    const placing: Promise<void> = capture.then((media: CallMediaKinds) => h.manager.start('c1', [{ cid: PEER, username: 'bob' }], media, DIRECT_CALL, null));

    h.manager.sendFrame(FRAME);
    expect(h.kinds()).toEqual([]);
    expect(h.openSession).not.toHaveBeenCalled();
    expect(h.sendFrame).not.toHaveBeenCalled();

    allow();
    await placing;
    expect(h.kinds()).toEqual(['CallInvite']);
    // Ringing: the microphone runs, and still no frame leaves, for there is no session to carry it.
    h.manager.sendFrame(FRAME);
    expect(h.sendFrame).not.toHaveBeenCalled();
    expect(h.openSession).not.toHaveBeenCalled();

    await h.manager.handleSignal(PEER, 'bob', accept);
    expect(h.openSession).toHaveBeenCalledWith(PEER, expect.objectContaining({ takeOver: true }));
    h.manager.sendFrame(FRAME);
    expect(h.sendFrame).toHaveBeenCalledTimes(1);
  });
});

describe('a callee who leaves the microphone prompt open', () => {
  it('answers and opens the media session only once it is allowed, however late', async () => {
    const h: Harness = harness();
    await h.manager.handleSignal(PEER, 'bob', invite);
    const { capture, allow } = prompt();
    const answering: Promise<void> = capture.then((media: CallMediaKinds) => h.manager.accept(media, null));

    h.manager.sendFrame(FRAME);
    expect(h.kinds()).toEqual([]);
    expect(h.openSession).not.toHaveBeenCalled();
    expect(h.sendFrame).not.toHaveBeenCalled();

    allow();
    await answering;
    expect(h.kinds()).toContain('CallAccept');
    expect(h.openSession).toHaveBeenCalledWith(PEER, expect.objectContaining({ takeOver: true }));
    expect(h.manager.getState()?.status).toBe('active');
    h.manager.sendFrame(FRAME);
    expect(h.sendFrame).toHaveBeenCalledTimes(1);
  });

  it('opens nothing when the caller gave up while the prompt was open', async () => {
    const h: Harness = harness();
    await h.manager.handleSignal(PEER, 'bob', invite);
    const { capture, allow } = prompt();
    const answering: Promise<void> = capture.then((media: CallMediaKinds) => h.manager.accept(media, null));
    await h.manager.handleSignal(PEER, 'bob', { kind: 'CallEnd', call_id: 'c1', reason: 'unanswered' } as CallSignalPayload);

    allow();
    await answering;
    expect(h.openSession).not.toHaveBeenCalled();
    expect(h.kinds()).not.toContain('CallAccept');
    h.manager.sendFrame(FRAME);
    expect(h.sendFrame).not.toHaveBeenCalled();
  });

});
