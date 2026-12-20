/**
 * A read receipt that lands while the leader tab hands over is still shown.
 *
 * One browser has one socket to the agent, owned by the leader tab. When that tab closes, the
 * agent has no connection for this tab's session until the new leader opens one and claims it
 * (follower-session-claims.ts). The agent applies a peer's receipt to its store whatever happens
 * (conversations/read_receipts.rs) and announces it as a ConversationEvent to every window
 * attached to the session -- in the gap, none. The window learns of a missed event only from the
 * NEXT event's `seq`, so in a quiet chat the reader's message said "Sent" for good, although the
 * agent knew it was read. The same holds for anything else announced in the gap: a message in,
 * an edit, a reaction.
 *
 * Real: the window's event binding (bind-agent-conversations.ts), its applier, the conversation
 * cache, the open chat's history port (peer-history.ts), which the pane reads again on 'changed',
 * and the instance channel's dispatch that puts the new leader's claim on this tab's bus. Stood
 * in: the agent's store behind the messenger's reads (they cross the socket), and the account
 * re-read, counted (it refreshes metadata and keeps the messages the window holds).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { ConversationEvent } from 'citadel-internal-service-wasm-client';
import { bindAgentConversations } from '../bind-agent-conversations';
import { ConversationManager } from '../../p2p/conversation-manager';
import type { P2PMessage } from '../../p2p/p2p-types';
import type { P2PMessengerManager } from '../../p2p/p2p-messenger-manager';
import { peerHistory } from '@/lib/chat/transport/peer-history';
import type { ChatMessage, HistoryEvent } from '@/lib/chat/transport/chat-transport';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';
import type { ChannelMessage } from '@/lib/multi-instance/channel-types';
import type { LeaderElectionState } from '@/lib/multi-instance/channel-leader-election';

const ME: bigint = 11n;
const BOB: bigint = 22n;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function mine(status: P2PMessage['status']): P2PMessage {
  return { id: 'm1', content: 'hello', sender_cid: ME, recipient_cid: BOB, timestamp: 1000, index: 1, status, message_type: 'text' };
}

function appended(message: P2PMessage): ConversationEvent {
  return {
    cid: ME, peer_cid: BOB, seq: 1n, kind: 'Appended', message, message_id: null, metadata: null,
    account_username: 'me', peer_username: 'bob', preview: '', request_id: null,
  };
}

interface Window { conversations: ConversationManager; resyncs: number; agentStore: P2PMessage[]; onScreen: readonly ChatMessage[] }

/** The open chat with Bob, as the pane drives it: it reads its history again on 'changed'. */
function openChat(w: Window): void {
  const messenger: Partial<P2PMessengerManager> = {
    onMessage: () => (): void => undefined,
    onMessageStatusChange: () => (): void => undefined,
    waitForReady: async (): Promise<void> => undefined,
    syncConnectionsFromBackend: async (): Promise<void> => undefined,
    earlierMessages: async () => 'AllHere',
    getConversationMetadata: async () => ({ peerCid: BOB, latestPage: 0 }) as Awaited<ReturnType<P2PMessengerManager['getConversationMetadata']>>,
    loadLatestMessages: async (): Promise<P2PMessage[]> => w.agentStore.map((m: P2PMessage): P2PMessage => ({ ...m })),
  };
  const history: ReturnType<typeof peerHistory> = peerHistory(messenger as P2PMessengerManager, { cid: BOB, name: 'Bob', username: 'bob' }, { cid: ME, displayName: 'Me' } as Parameters<typeof peerHistory>[2]);
  history.subscribe((event: HistoryEvent): void => {
    if (event.kind === 'changed') void history.loadLatest().then((page) => { w.onScreen = page.messages; });
  });
}

let window_: Window;

beforeEach(async () => {
  const conversations: ConversationManager = new ConversationManager({ getCurrentCid: async () => ME, maxMessagesPerConversation: 100, maxQueueSize: 100 });
  const w: Window = { conversations, resyncs: 0, agentStore: [mine('sent')], onScreen: [] };
  bindAgentConversations((event: string, handler: (data: unknown) => void): void => { eventEmitter.on(event, handler); }, {
    ownCid: async (): Promise<bigint> => ME,
    getOrCreateConversation: (p, u) => conversations.getOrCreateConversation(p, u),
    holdInMemory: (p, m) => conversations.holdInMemory(p, m),
    clearMessages: (p) => conversations.clearMessages(p),
    notifyMessage: (): void => undefined,
    notifyStatus: (): void => undefined,
    notifyArrived: (): void => undefined,
    emit: (name: string, data?: unknown): void => { eventEmitter.emit(name, data); },
    resync: async (): Promise<void> => { w.resyncs += 1; },
    peers: (): bigint[] => [BOB],
    activePeer: (): bigint => BOB,
    findMessage: async (): Promise<null> => null,
  });
  openChat(w);
  // The reader's message, as the agent announced it while the old leader still carried the session.
  eventEmitter.emit('websocket-message', { ConversationEvent: appended(mine('sent')) });
  await settle();
  w.onScreen = [{ ...mine('sent'), author: { own: true, name: 'Me', username: null }, share: null }];
  window_ = w;
});

const shown = (): P2PMessage['status'] | undefined => window_.onScreen.find((m: ChatMessage) => m.id === 'm1')?.status;

describe('a leader handover', () => {
  it("of another account's session leaves this window as it is", async () => {
    eventEmitter.emit<ClaimedEvent>(SESSION_CLAIMED, { cid: ME + 1n, relayed: true });
    await settle();
    expect(window_.resyncs).toBe(0);
    expect(shown()).toBe('sent');
  });

  it("that claims this window's session reads again what the agent announced to nobody, and the open chat with it", async () => {
    expect(shown()).toBe('sent');
    // Bob reads it while no connection carries the session: the agent stores it, and its
    // ConversationEvent reaches no window.
    window_.agentStore = [mine('read')];

    const { dispatchChannelMessage }: typeof import('@/lib/multi-instance/channel-message-dispatch') = await import('@/lib/multi-instance/channel-message-dispatch');
    const claim: ChannelMessage = { type: 'session-claimed', targetInstanceId: '*', senderInstanceId: 'new-leader', timestamp: 0, payload: { cid: ME } };
    dispatchChannelMessage(claim, {} as LeaderElectionState, () => {});
    await settle();

    expect(shown(), 'the open chat must read again the receipt the agent holds').toBe('read');
    expect(window_.resyncs, 'and the account\'s conversations with it').toBe(1);
  });
});
