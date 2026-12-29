/**
 * An automatic frame that cannot go -- a typing indicator, a receipt, a probe -- is said to nobody
 * and written down: the debug log and the bug report's connection trace, never a toast. Only what
 * the person sent shows a failure, on its own bubble. A dead link fails every frame, so the trace
 * notes one per contact per interval rather than one per frame.
 *
 * Real: the plain sender, the dispatch that builds the request, the failure reader, the event bus
 * and the connection trace. Stood in: the websocket service beneath the plain sender (it refuses,
 * as a paused contact or a lost socket does) and the socket beneath the dispatch (records).
 *
 * Controls: make `sendPlainCommand` rethrow instead of noting → the first case fails; drop the
 * `noteAutomaticSendFailure` call in `consumeSendFailure`'s automatic branch → the second does;
 * drop the per-contact interval check in `noteAutomaticSendFailure` → the third does.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { ConnectionEvent } from '@/lib/bug-report/connection-trace';
import type { P2PConfig } from '@/lib/websocket/p2p-operations';

const OURS: bigint = 8201n;
vi.mock('../../websocket-service', () => ({
  websocketService: {
    sendP2PMessageBytes: async (): Promise<void> => { throw new Error('the link is gone'); },
    sendP2PMessageReliable: async (): Promise<void> => { throw new Error('not this road'); },
  },
}));
vi.mock('../../p2p-auto-connect-service', () => ({
  p2pAutoConnectService: { ensurePeerConnectedInBackground: async (): Promise<void> => {} },
}));

const { MessageSender } = await import('../message-sender');
const { consumeSendFailure } = await import('../send-failure');
const { sendP2PMessageBytes } = await import('@/lib/websocket/p2p-message-dispatch');
const { installConnectionTrace, connectionTraceSnapshot } = await import('@/lib/bug-report/connection-trace');
const { eventEmitter } = await import('@/lib/event-emitter');
const { createTyping } = await import('@/types/messaging-layer');

const sender: InstanceType<typeof MessageSender> = new MessageSender({
  getCurrentCid: async (): Promise<bigint> => OURS,
  getOrCreateConversation: () => ({ lastMessageIndex: 0 }),
} as unknown as ConstructorParameters<typeof MessageSender>[0]);

const sent: Array<{ Message: { request_id: string } }> = [];
const socket: P2PConfig = {
  sendMessage: async (m: unknown): Promise<void> => { sent.push(m as { Message: { request_id: string } }); },
  isLeader: (): boolean => true,
  turnFor: (() => null) as unknown as P2PConfig['turnFor'],
  securityFor: async () => 'Standard',
};

const failed = (): string[] => connectionTraceSnapshot()
  .filter((e: ConnectionEvent): boolean => e.kind === 'auto-send-failed').map((e: ConnectionEvent): string => e.detail);

async function toastsDuring(act: () => Promise<unknown>): Promise<number> {
  let count: number = 0;
  const off: () => void = eventEmitter.on('p2p:send-failed', (): void => { count += 1; });
  await act();
  off();
  return count;
}

beforeAll((): void => {
  installConnectionTrace('0a1b2c3d', { now: (): number => 1, load: (): unknown => null, save: (): void => undefined });
});

describe('an automatic frame that cannot go', () => {
  it('is refused quietly by the plain sender and traced by kind and error name', async () => {
    expect(await toastsDuring(async () => { await sender.sendPlainMessage(8202n, createTyping()); })).toBe(0);
    expect(failed()).toContain('Typing:Error');
  });

  it('is traced when the agent answers that the link is not there, without a toast', async () => {
    await sendP2PMessageBytes(socket, OURS, 8203n, new Uint8Array([1]), 'CallHeartbeat');
    const answer: unknown = { MessageSendFailure: { cid: OURS, message: 'Peer connection for 8203 not found', request_id: sent[0].Message.request_id } };
    let consumed: boolean = false;
    expect(await toastsDuring(async () => { consumed = consumeSendFailure(answer); })).toBe(0);
    expect(consumed).toBe(true);
    expect(failed()).toContain('CallHeartbeat:no-channel');
  });

  it('is traced once per contact per interval, not once per frame', async () => {
    const before: number = failed().length;
    await sender.sendPlainMessage(8204n, createTyping());
    await sender.sendPlainMessage(8204n, createTyping());
    await sender.sendPlainMessage(8204n, createTyping());
    expect(failed().length - before).toBe(1);
    await sender.sendPlainMessage(8205n, createTyping());
    expect(failed().length - before).toBe(2);
  });
});
