/**
 * Traffic nobody typed -- typing, presence, the readiness probe and its answer, delivery and read
 * receipts -- goes straight onto the live link (`InternalServiceRequest::Message`, delivery
 * named by its kind), never into the reliable ILM queue. That queue holds 1024 unacknowledged frames
 * per contact device, and automatic frames were filling it ahead of the person's own messages.
 * What the person wrote stays reliable. The bytes are the same CBOR P2P command either way.
 *
 * Real: the sender, the send operations, the command builders, the probe manager. Stood in: the
 * websocket service (the agent socket beneath it; its own gates are covered in
 * websocket-service/__tests__) and the auto-connect service (it dials peers).
 *
 * Control: make `sendPlainCommand` call `sendAtChatLevel` (the reliable road) → the receipt,
 * presence and probe cases fail; make `sendMessageAck` call `sendP2PCommand` → the receipt cases fail.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { P2PCommand, P2PMessagingLayerPayload, P2PMessageAckPayload } from '@/types/p2p-commands';

const OURS: bigint = 8101n;
const PEER: bigint = 8102n;

const plain: Array<{ peer: bigint; bytes: Uint8Array; delivery: string }> = [];
const reliable: Array<{ peer: bigint; bytes: Uint8Array }> = [];
vi.mock('../../websocket-service', () => ({
  websocketService: {
    sendP2PMessageBytes: async (_cid: bigint, peer: bigint, bytes: Uint8Array, delivery: string): Promise<void> => {
      plain.push({ peer, bytes, delivery });
    },
    sendP2PMessageReliable: async (_cid: bigint, peer: bigint, bytes: Uint8Array): Promise<void> => {
      reliable.push({ peer, bytes });
    },
  },
}));
vi.mock('../../p2p-auto-connect-service', () => ({
  p2pAutoConnectService: { ensurePeerConnectedInBackground: async (): Promise<void> => {} },
}));

const { MessageSender } = await import('../message-sender');
const { CheckStateManager } = await import('../checkstate-manager');
const { sendTransferResponseSignal } = await import('../../file-transfer/in-band-signals');
const { createMessagingLayerCommand, deserializeP2PCommand } = await import('@/types/p2p-commands');
const { createMessage, createTyping, createOnline } = await import('@/types/messaging-layer');
const { createScreenshotNotice } = await import('@/types/screenshot-notice-layer');

type Sender = InstanceType<typeof MessageSender>;
const sender: Sender = new MessageSender({
  getCurrentCid: async (): Promise<bigint> => OURS,
  getOrCreateConversation: () => ({ lastMessageIndex: 0 }),
} as unknown as ConstructorParameters<typeof MessageSender>[0]);

const layerOf = (bytes: Uint8Array): string => (deserializeP2PCommand(bytes).payload as P2PMessagingLayerPayload).layer.type;

beforeEach((): void => { plain.length = 0; reliable.length = 0; localStorage.clear(); });

describe('an automatic frame', () => {
  it('a delivery receipt goes plain, named as a receipt, as the same MessageAck command', async () => {
    await sender.sendMessageAck('m1', 'delivered', PEER);
    expect(reliable).toEqual([]);
    expect(plain.map((s) => [s.peer, s.delivery])).toEqual([[PEER, 'MessageAck']]);
    const command: P2PCommand = deserializeP2PCommand(plain[0].bytes);
    expect(command.type).toBe('MessageAck');
    expect((command.payload as P2PMessageAckPayload).ack_type).toBe('delivered');
  });

  it('a read receipt goes plain too', async () => {
    await sender.sendMessageAck('m1', 'read', PEER);
    expect(reliable).toEqual([]);
    expect(plain.map((s) => s.delivery)).toEqual(['MessageAck']);
  });

  it('typing and presence go plain', async () => {
    await sender.sendPlainMessage(PEER, createTyping());
    await sender.sendPlainMessage(PEER, createOnline());
    expect(reliable).toEqual([]);
    expect(plain.map((s) => layerOf(s.bytes))).toEqual(['Typing', 'Online']);
  });

  it('the readiness probe and its answer go plain', async () => {
    const checks: InstanceType<typeof CheckStateManager> = new CheckStateManager({
      timeout: 20,
      sendPlain: (peer: bigint, command: P2PCommand): Promise<boolean> => sender.trySendPlainCommand(peer, command),
      getCurrentCid: async (): Promise<bigint> => OURS,
      getLastMessageIndex: (): number => 0,
    });
    await checks.sendCheckStateResponse(PEER);
    expect(await checks.tryEnsurePeerReady(PEER)).toBe(false);
    expect(reliable).toEqual([]);
    expect(plain.map((s) => layerOf(s.bytes))).toEqual(['CheckStateResponse', 'CheckState']);
  });
});

describe('what the person wrote', () => {
  it('a chat command, a screenshot notice and a file-transfer signal stay reliable', async () => {
    await sender.sendP2PCommand(PEER, createMessagingLayerCommand(createMessage('hi'), OURS, PEER, 0));
    await sender.sendRawMessage(PEER, createScreenshotNotice(1));
    await sendTransferResponseSignal(OURS, PEER, 'transfer-1', true);
    expect(plain).toEqual([]);
    expect(reliable).toHaveLength(3);
  });
});

/** The manager wires these in a singleton constructor that cannot run without the app, so its wiring is read. */
describe('the messenger manager', () => {
  const src: string = readFileSync(join(__dirname, '../p2p-messenger-manager.ts'), 'utf8');
  it('sends presence and typing through the plain sender', () => {
    expect(src).toMatch(/sendCommand: [^\n]*this\.messageSender\.sendPlainMessage\(peerCid, layer\)/);
  });
  it('sends the readiness probe through the plain sender', () => {
    expect(src).toMatch(/sendPlain: \(peerCid, command\)[^\n]*this\.messageSender\.trySendPlainCommand\(peerCid, command\)/);
  });
});
