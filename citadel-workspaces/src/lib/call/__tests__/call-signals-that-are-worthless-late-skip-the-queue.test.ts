/**
 * A call signal that is worthless when late -- a keyframe request, a heartbeat, an annotation
 * point -- goes plain, straight onto the live link, and never waits behind the reliable signals'
 * chain. Call control that must arrive (invite, accept, decline, end, a media-state change) stays
 * on the reliable road, in order. Automatic signals queued in the ILM ate the 1024 frames each
 * contact device's queue holds; a heartbeat delivered late also says a gone peer is still there.
 *
 * Real: the transport and its signal chain. Stood in: the two send operations beneath it (their
 * own roads are covered in p2p/__tests__/automatic-frames-go-straight-onto-the-link.test.ts).
 *
 * Controls: class every signal reliable in `CLASS_BY_CALL_SIGNAL` (p2p/delivery-class.ts) → the plain kinds go reliable and the first case fails; send
 * plain signals through `signalChain` → the second case fails (the heartbeat waits behind the
 * stalled invite).
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import type { CallSignalPayload } from '@/types/p2p-commands';

const sendP2PCommand: Mock = vi.hoisted(() => vi.fn());
const sendPlainCommand: Mock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/p2p/message-send-operations', () => ({ sendP2PCommand, sendPlainCommand }));

import { WebSocketCallTransport } from '../websocket-call-transport';
import type { MessageSenderConfig } from '@/lib/p2p/message-sender-types';

const media: { audio: boolean; video: boolean; screen: boolean } = { audio: true, video: false, screen: false };
const codecs: { audio: string[]; video: never[] } = { audio: ['opus'], video: [] };
const SIGNALS: readonly CallSignalPayload[] = [
  { kind: 'CallInvite', call_id: 'c', media, codecs, media_wire_version: 1 },
  { kind: 'CallAccept', call_id: 'c', media, codecs },
  { kind: 'CallDecline', call_id: 'c', reason: 'busy' },
  { kind: 'CallEnd', call_id: 'c', reason: 'hangup' },
  { kind: 'CallMediaState', call_id: 'c', media },
  { kind: 'CallAnnotate', call_id: 'c', stroke_id: 's', author: 'a', x: 0.5, y: 0.5 },
  { kind: 'CallKeyframeRequest', call_id: 'c', track: 1 },
  { kind: 'CallHeartbeat', call_id: 'c', link: 'good' },
];

function transport(): WebSocketCallTransport {
  return new WebSocketCallTransport({ selfCid: 1n, senderConfig: { getCurrentCid: async () => 1n } as MessageSenderConfig, relayFor: async (): Promise<null> => null });
}

const kindsSentBy = (send: Mock): string[] => send.mock.calls.map((call: unknown[]): string => (call[2] as { payload: CallSignalPayload }).payload.kind);

beforeEach((): void => {
  sendP2PCommand.mockReset().mockResolvedValue(undefined);
  sendPlainCommand.mockReset().mockResolvedValue(undefined);
});

describe('a call signal', () => {
  it('goes plain when it is worthless late, reliable when it must arrive', async () => {
    const t: WebSocketCallTransport = transport();
    for (const signal of SIGNALS) await t.sendSignal(2n, signal);
    expect(kindsSentBy(sendPlainCommand)).toEqual(['CallAnnotate', 'CallKeyframeRequest', 'CallHeartbeat']);
    expect(kindsSentBy(sendP2PCommand)).toEqual(['CallInvite', 'CallAccept', 'CallDecline', 'CallEnd', 'CallMediaState']);
  });

  it('that goes plain does not wait behind a stalled reliable one', async () => {
    // Fake time: the chain gives up on a stalled send after SIGNAL_QUEUE_MAX_WAIT_MS, so a plain
    // signal that waited in it would still go out eventually -- just seconds late.
    vi.useFakeTimers();
    try {
      sendP2PCommand.mockImplementationOnce(() => new Promise<void>(() => undefined));
      const t: WebSocketCallTransport = transport();
      void t.sendSignal(2n, SIGNALS[0]);
      void t.sendSignal(2n, { kind: 'CallHeartbeat', call_id: 'c' });
      await vi.advanceTimersByTimeAsync(0);
      expect(kindsSentBy(sendPlainCommand)).toEqual(['CallHeartbeat']);
    } finally {
      vi.useRealTimers();
    }
  });
});
