/**
 * Field report: the far side heard nothing while this side's speaking ring moved. The ring reads
 * the microphone's AudioData as CallSession hands it to the encoder, so capture worked; this
 * follows that same AudioData the rest of the way this page owns: encoded, framed, and put on the
 * agent socket by the tab that holds it, in a leader and in a follower tab.
 *
 * Mocked: the socket client and the tab channel (the I/O boundary, as in
 * a-follower-tab-carries-a-call), and AudioEncoder, which jsdom does not have.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { CALL_KIND_AUDIO, CALL_TRACK_AUDIO } from '@/types/call-signals';

const tab: { isLeader: boolean } = vi.hoisted(() => ({ isLeader: true }));
const channelSend: Mock = vi.hoisted(() => vi.fn());
const sendMediaFrame: Mock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/multi-instance', () => ({
  instanceManager: { get isLeader(): boolean { return tab.isLeader; } },
  instanceChannel: { send: channelSend },
}));
vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    getClient: (): { sendMediaFrame: typeof sendMediaFrame } | null => (tab.isLeader ? { sendMediaFrame } : null),
    getWasmClient: async (): Promise<null> => null,
    sendRequest: vi.fn(),
  },
}));

import { SendEncoder } from '../send-encoder';
import { WebSocketCallTransport } from '../websocket-call-transport';
import { deliverRelayedFrame } from '@/lib/multi-instance/media-frame-relay';
import type { MessageSenderConfig } from '@/lib/p2p/message-sender-types';
import type { WireFrame } from '../frame-codec';

const ME: bigint = 11n;
const PEER: bigint = 22n;
const OPUS: readonly number[] = [0xfc, 0x01, 0x02];

/** Encodes whatever it is given into one Opus-sized chunk, as WebCodecs would. */
class FakeAudioEncoder {
  state: string = 'unconfigured';
  constructor(private readonly init: { output: (chunk: unknown) => void }) {}
  configure(): void { this.state = 'configured'; }
  encode(data: { timestamp: number }): void {
    this.init.output({ timestamp: data.timestamp, byteLength: OPUS.length, copyTo: (dst: Uint8Array): void => dst.set(OPUS) });
  }
  close(): void { this.state = 'closed'; }
}

function microphone(timestamp: number): AudioData {
  return { sampleRate: 48_000, numberOfChannels: 1, timestamp, close: (): void => {} } as unknown as AudioData;
}

/** The send path from the encoder on, as CallManager.sendFrame wires it for one peer. */
function sendPath(): SendEncoder {
  const transport: WebSocketCallTransport = new WebSocketCallTransport({
    selfCid: ME,
    senderConfig: { getCurrentCid: async () => ME } as MessageSenderConfig,
    relayFor: async (): Promise<null> => null,
  });
  return new SendEncoder((frame: WireFrame) => transport.sendFrame(PEER, frame, false), () => {}, () => {});
}

function expectAudioOnTheSocket(count: number): void {
  expect(sendMediaFrame, 'the peer hears nothing').toHaveBeenCalledTimes(count);
  for (const [cid, peer, track, kind, , , payload] of sendMediaFrame.mock.calls) {
    expect([cid, peer, track, kind]).toEqual([ME, PEER, CALL_TRACK_AUDIO, CALL_KIND_AUDIO]);
    expect([...(payload as Uint8Array)]).toEqual(OPUS);
  }
}

beforeEach(() => {
  channelSend.mockReset();
  sendMediaFrame.mockReset();
  vi.stubGlobal('AudioEncoder', FakeAudioEncoder);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the microphone reaches the agent socket', () => {
  it('from the tab that holds the socket', () => {
    tab.isLeader = true;
    const send: SendEncoder = sendPath();
    for (let i: number = 0; i < 3; i += 1) send.encodeAudio(microphone(i * 20_000));
    expectAudioOnTheSocket(3);
  });

  it('from a follower tab, through the leader', () => {
    tab.isLeader = false;
    const send: SendEncoder = sendPath();
    for (let i: number = 0; i < 3; i += 1) send.encodeAudio(microphone(i * 20_000));
    expect(sendMediaFrame).not.toHaveBeenCalled();
    // The leader's end of the tab channel puts each relayed frame on its socket.
    for (const [message] of channelSend.mock.calls) {
      deliverRelayedFrame((message as { payload: unknown }).payload, true, { sendMediaFrame }, (): boolean => true);
    }
    expectAudioOnTheSocket(3);
  });
});
