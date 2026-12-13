/**
 * Every road into the reliable send carries the hint its payload was built
 * with, and a caller that gives none sends none.
 *
 * Stood in: the websocket service (the agent socket beneath it; the service's
 * own threading is covered in websocket-service/__tests__), the auto-connect
 * service (it dials peers), and the RE-VFS deps (they are its I/O by design).
 * The senders, the command builders and the hint table are production code.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompressionHint } from 'citadel-workspace-client-ts';

const OURS: bigint = 8001n;
const PEER: bigint = 8002n;

const sends: Array<{ peer: bigint; hint: CompressionHint | undefined; args: number }> = [];
vi.mock('../../websocket-service', () => ({
  websocketService: {
    sendP2PMessageReliable: async (...args: [bigint, bigint, Uint8Array, unknown, CompressionHint | undefined]): Promise<void> => {
      sends.push({ peer: args[1], hint: args[4], args: args.length });
    },
  },
}));
vi.mock('../../p2p-auto-connect-service', () => ({
  p2pAutoConnectService: { ensurePeerConnectedInBackground: async (): Promise<void> => {} },
}));

const { sendAtChatLevel, sendP2PCommand, sendRawMessage } = await import('../message-send-operations');
const { sendTransferResponseSignal } = await import('../../file-transfer/in-band-signals');
const { RevfsIO } = await import('../../revfs/revfs-io');
const { createMessagingLayerCommand } = await import('@/types/p2p-commands');
const { createMessage } = await import('@/types/messaging-layer');
const { createScreenshotNotice } = await import('@/types/screenshot-notice-layer');

type SenderConfig = Parameters<typeof sendP2PCommand>[0];
const config: SenderConfig = {
  getCurrentCid: async (): Promise<bigint> => OURS,
  getOrCreateConversation: () => ({ lastMessageIndex: 0 }),
} as unknown as SenderConfig;

describe('a reliable send', () => {
  beforeEach((): void => { sends.length = 0; localStorage.clear(); });

  it('of a chat command carries cbor-command', async () => {
    await sendP2PCommand(config, PEER, createMessagingLayerCommand(createMessage('hi'), OURS, PEER, 0));
    expect(sends).toEqual([{ peer: PEER, hint: 'cbor-command', args: 5 }]);
  });

  it('of a raw layer (a screenshot notice) carries cbor-command', async () => {
    await sendRawMessage(config, PEER, createScreenshotNotice(1));
    expect(sends.map((s) => s.hint)).toEqual(['cbor-command']);
  });

  it('of a file-transfer signal carries cbor-command', async () => {
    await sendTransferResponseSignal(OURS, PEER, 'transfer-1', true);
    expect(sends.map((s) => s.hint)).toEqual(['cbor-command']);
  });

  it('with no hint from its caller sends none', async () => {
    await sendAtChatLevel(OURS, PEER, new Uint8Array([1]));
    expect(sends).toEqual([{ peer: PEER, hint: undefined, args: 5 }]);
  });
});

describe('the sender that takes bytes through its own deps', () => {
  it('RE-VFS hands its transport json for a tree operation', async () => {
    const seen: Array<CompressionHint | undefined> = [];
    const io: InstanceType<typeof RevfsIO> = new RevfsIO({
      openPeerChannel: async (): Promise<boolean> => true,
      sendP2PMessageReliable: async (_l: bigint, _p: bigint, _b: Uint8Array, hint: CompressionHint | undefined): Promise<void> => { seen.push(hint); },
      getCurrentCid: async (): Promise<bigint> => OURS,
      sendInternalServiceRequest: async (): Promise<void> => {},
    });
    await io.execute({ type: 'send-revfs-op', peerCid: PEER, operation: { op_id: 'o', op_type: 'Mkdir', path: '/d', timestamp: 1 } as never });
    expect(seen).toEqual(['json']);
  });
});

/**
 * (CheckState is not here: it goes plain, which carries no hint --
 * automatic-frames-go-straight-onto-the-link.test.ts.)
 *
 * RE-VFS's dep is wired to the real transport in a React effect, which cannot
 * run without the app. So the wiring itself is read: it must pass the hint it
 * is given onward.
 */
describe('the wiring of those deps', () => {
  const SRC: string = join(__dirname, '../../..');
  it('the connection handler passes RE-VFS’s hint to the reliable send', () => {
    const src: string = readFileSync(join(SRC, 'components/hooks/useConnectionHandler.ts'), 'utf8');
    expect(src).toMatch(/sendP2PMessageReliable: \(localCid, peerCid, message, compressionHint\) =>\s*websocketService\.sendP2PMessageReliable\(localCid, peerCid, message, undefined, compressionHint\)/);
  });
});
