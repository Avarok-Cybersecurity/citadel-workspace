/**
 * A typing indicator survives a leader handover, both ways.
 *
 * When the leader tab closes, a follower is elected, opens its own socket and claims every tab's
 * session. Nothing about typing lives in the leader: the "typing…" a tab shows is cleared by a
 * timer in that tab (message-handler-routing.ts), and the notices a tab sends come from a poll in
 * that tab (presence-manager.ts). So a notice heard just before the handover still clears, and the
 * reader's typing after it is still sent -- a notice lost in the gap is only a lapse, which the
 * next poll repairs.
 *
 * Real: the inbound dispatch and its typing handler, the presence manager's poll, and the event
 * bus the handover's signals travel on. Stood in: the conversation map and the listeners (a test
 * has no chat pane), and the plain send to the peer, recorded -- the socket is the I/O boundary.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleMessagingLayerCommand } from '../message-handler-routing';
import { PresenceManager } from '../presence-manager';
import type { MessageHandlerConfig } from '../message-handler-types';
import type { FileTransferMessageHandler } from '../file-transfer-message-handler';
import type { P2PConversation } from '../p2p-types';
import { createTyping, MessagingLayerType, TYPING_DISPLAY_DURATION_MS, TYPING_POLL_INTERVAL_MS, type MessagingLayer } from '@/types/messaging-layer';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';

const ME: bigint = 7n;
const PEER: bigint = 42n;

/** What the old leader's going and the new leader's claim say on this tab's bus. */
function handOver(): void {
  eventEmitter.emit('websocket-disconnected', {});
  eventEmitter.emit('instance:leader-changed', { isLeader: false });
  eventEmitter.emit<ClaimedEvent>(SESSION_CLAIMED, { cid: ME, relayed: true });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a peer typing across a leader handover', () => {
  it('clears from this tab on its own, the timer being this tab\'s', async () => {
    const conversations: Map<bigint, P2PConversation> = new Map();
    const shown: boolean[] = [];
    const config: Partial<MessageHandlerConfig> = {
      getOrCreateConversation: (peer: bigint): P2PConversation => {
        const existing: P2PConversation | undefined = conversations.get(peer);
        if (existing) return existing;
        const created: P2PConversation = { peerCid: peer, messages: [], unreadCount: 0, typing: false } as unknown as P2PConversation;
        conversations.set(peer, created);
        return created;
      },
      getConversations: (): Map<bigint, P2PConversation> => conversations,
      notifyTypingListeners: (_peer: bigint, typing: boolean): void => { shown.push(typing); },
      markPeerReady: (): void => undefined,
    };
    // Only the typing branch runs, which reads none of the file-transfer handler.
    await handleMessagingLayerCommand(config as MessageHandlerConfig, {} as FileTransferMessageHandler, { layer: createTyping() } as Parameters<typeof handleMessagingLayerCommand>[2], PEER, ME);
    expect(shown).toEqual([true]);

    handOver();
    vi.advanceTimersByTime(TYPING_DISPLAY_DURATION_MS);
    expect(shown, '"typing…" must not outlive the leader that carried it').toEqual([true, false]);
    expect(conversations.get(PEER)?.typing).toBe(false);
  });
});

describe('the reader typing across a leader handover', () => {
  it('is still told to the peer once the new leader carries the session', () => {
    const sent: MessagingLayer[] = [];
    const presence: PresenceManager = new PresenceManager({
      sendCommand: async (_peer: bigint, layer: MessagingLayer): Promise<void> => { sent.push(layer); },
      getConnectedPeers: (): bigint[] => [PEER],
    });
    let draft: string = '';
    presence.startTypingPolling(PEER, (): string => draft);

    draft = 'hel';
    vi.advanceTimersByTime(TYPING_POLL_INTERVAL_MS);
    expect(sent.map((l: MessagingLayer) => l.type)).toEqual([MessagingLayerType.Typing]);

    handOver();
    draft = 'hello th';
    vi.advanceTimersByTime(TYPING_DISPLAY_DURATION_MS);
    expect(sent.map((l: MessagingLayer) => l.type), 'the poll must keep going in this tab').toEqual([MessagingLayerType.Typing, MessagingLayerType.Typing]);
    presence.stopTypingPolling(PEER);
  });
});
