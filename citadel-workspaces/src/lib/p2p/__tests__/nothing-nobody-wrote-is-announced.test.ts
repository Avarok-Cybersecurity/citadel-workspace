/**
 * Nothing a person did not write is announced as a message that failed.
 *
 * Seen live: "Message not sent -- The connection to this contact is not open yet" during a call,
 * with nothing typed. That reason answers only a frame handed straight to the link
 * (requests/message.rs), and no message a person writes travels that way: every one of those
 * toasts was about a heartbeat, a receipt, a typing mark or a document's sync. The frame had been
 * marked at its send, in the memory of the window that sent it, and an answer that found no mark
 * was taken for the person's own. An answer loses its mark in more ways than one: it is delivered
 * to every window of the account, it can arrive twice, and it can outlive the mark.
 *
 * So the rule is the other way round. A failure is announced only when the agent itself says a
 * queued message was lost (it names no request); whatever answers a request is its sender's to
 * show, on the thing that was sent.
 *
 * Real: the dispatch, the failure reader and its verdict, the event bus, the connection trace.
 * Stood in: the socket (records what was handed to it).
 *
 * Controls: in `judgeSendFailure`, announce an answer this window holds no record of -> the first
 * four cases fail; drop the `lost-from-queue` branch -> the fifth fails.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { sendP2PMessageBytes } from '@/lib/websocket/p2p-message-dispatch';
import type { P2PConfig } from '@/lib/websocket/p2p-operations';
import { consumeSendFailure, judgeSendFailure, resetSendFailureThrottle } from '../send-failure';
import { eventEmitter } from '@/lib/event-emitter';
import { installConnectionTrace, connectionTraceSnapshot, type ConnectionEvent } from '@/lib/bug-report/connection-trace';
import { MessagingLayerType } from '@/types/messaging-layer';

const OURS: bigint = 7n;
const PEER: bigint = 42n;
const NO_CHANNEL: string = `Peer connection for ${PEER} not found`;

let sent: Array<{ Message: { request_id: string } }> = [];
const socket: P2PConfig = {
  sendMessage: async (m: unknown): Promise<void> => { sent.push(m as { Message: { request_id: string } }); },
  isLeader: (): boolean => true,
  turnFor: (() => null) as unknown as P2PConfig['turnFor'],
  securityFor: async () => 'Standard',
};

const failure = (message: string, requestId: string | null): unknown => ({ MessageSendFailure: { cid: OURS, message, request_id: requestId } });

function announcedDuring(act: () => void): unknown[] {
  const seen: unknown[] = [];
  const off: () => void = eventEmitter.on('p2p:send-failed', (event: unknown): void => { seen.push(event); });
  act();
  off();
  return seen;
}

const traced = (): string[] => connectionTraceSnapshot()
  .filter((e: ConnectionEvent): boolean => e.kind === 'auto-send-failed').map((e: ConnectionEvent): string => e.detail);

beforeAll((): void => {
  installConnectionTrace('0a1b2c3d', { now: (): number => 1, load: (): unknown => null, save: (): void => undefined });
});
beforeEach((): void => { sent = []; resetSendFailureThrottle(); });

describe('a send failure nobody wrote', () => {
  it('from another window of the account is consumed, traced and said to nobody', () => {
    // Another window sent the frame: this one holds no record of the request.
    const answer: unknown = failure(NO_CHANNEL, crypto.randomUUID());
    let consumed: boolean = false;
    expect(announcedDuring((): void => { consumed = consumeSendFailure(answer); })).toEqual([]);
    expect(consumed).toBe(true);
    expect(traced()).toContain('elsewhere:no-channel');
  });

  it('answered twice is said to nobody the second time either', async () => {
    await sendP2PMessageBytes(socket, OURS, PEER, new Uint8Array([1]), 'CallHeartbeat');
    const answer: unknown = failure(NO_CHANNEL, sent[0].Message.request_id);
    expect(announcedDuring((): void => { consumeSendFailure(answer); consumeSendFailure(answer); })).toEqual([]);
    expect(traced()).toContain('CallHeartbeat:no-channel');
  });

  it('is traced by the kind of frame it was', async () => {
    await sendP2PMessageBytes(socket, OURS, 43n, new Uint8Array([1]), MessagingLayerType.Typing);
    expect(announcedDuring((): void => { consumeSendFailure(failure('Peer connection for 43 not found', sent[0].Message.request_id)); })).toEqual([]);
    expect(traced()).toContain('Typing:no-channel');
  });

  it('a refused call signal is not a message that was not sent', () => {
    // SendReliable's refusal: its own caller is told (the request rejects), and the call says so.
    const refused: unknown = failure('ILM refused the message: too many undelivered messages waiting', crypto.randomUUID());
    expect(announcedDuring((): void => { consumeSendFailure(refused); })).toEqual([]);
    expect(judgeSendFailure(refused, undefined)).toEqual({ kind: 'answers-a-request', cause: 'other' });
  });

  it("the agent's own word that a queued message was lost is still said, in its words", () => {
    const lost: string = 'A message to ada could not be delivered. Check your recent messages to them and send again if needed.';
    expect(announcedDuring((): void => { consumeSendFailure(failure(lost, null)); })).toEqual([{ cid: OURS, reason: lost }]);
  });
});

describe('the road straight onto the link', () => {
  it('takes only a kind that is worth nothing late', async () => {
    // @ts-expect-error a send must say what it is
    await sendP2PMessageBytes(socket, OURS, PEER, new Uint8Array([1]));
    // @ts-expect-error there is no "the person's message" on this road: it has no queue to keep one
    await sendP2PMessageBytes(socket, OURS, PEER, new Uint8Array([1]), 'user');
    // @ts-expect-error a call's invitation must arrive, so it travels the queue
    await sendP2PMessageBytes(socket, OURS, PEER, new Uint8Array([1]), 'CallInvite');
    // @ts-expect-error so does a chat message
    await sendP2PMessageBytes(socket, OURS, PEER, new Uint8Array([1]), MessagingLayerType.Message);
    expect(sent).toHaveLength(4);
  });
});
