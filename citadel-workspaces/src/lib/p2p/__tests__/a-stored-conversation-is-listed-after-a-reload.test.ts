/**
 * A conversation the agent has stored is listed after a reload.
 *
 * `loadFromStorage` rebuilt every stored conversation with an empty message window and dropped the
 * agent's `totalMessageCount` and `newestMessageTimestamp`. The sidebar then kept only conversations
 * whose window held a message, so after every page load each real conversation was treated as "no
 * conversation" until someone wrote in it, and a person with years of history was drawn as a bare
 * contact above "No conversations yet". A resync (an agent event out of sequence) re-ran the loader
 * and emptied the windows of conversations that had appeared since.
 *
 * Real: ConversationManager, its window rules and `listedConversations`. Stood in: the agent store
 * (agent I/O, reached over the agent's socket).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConversationMetadata, P2PMessage } from '../p2p-types';

const stored: { list: ConversationMetadata[] } = { list: [] };
vi.mock('../message-pagination-store', () => ({
  messagePaginationStore: {
    loadAllMetadata: async (): Promise<ConversationsHeld> => ({ conversations: stored.list, withInstalledAgent: [] }),
    appendMessageToPage: async (): Promise<void> => undefined,
  },
}));

import { ConversationManager } from '../conversation-manager';
import { listedConversations, type ListedConversation } from '../conversation-summary';
import type { ConversationsHeld } from '@/lib/agent-conversations/requests';

const ME: bigint = 7n;
const PEER: bigint = 8n;

function metadata(overrides: Partial<ConversationMetadata> = {}): ConversationMetadata {
  return {
    peerCid: PEER, ownerCid: ME, peerUsername: 'ada', totalMessageCount: 12, oldestMessageTimestamp: 100,
    newestMessageTimestamp: 1700, latestPage: 0, messagesPerPage: 50, unreadCount: 2, lastMessageIndex: 12, lastUpdated: 1700,
    ...overrides,
  };
}

function manager(): ConversationManager {
  return new ConversationManager({ getCurrentCid: async () => ME, maxMessagesPerConversation: 100, maxQueueSize: 100 });
}

function message(id: string, timestamp: number): P2PMessage {
  return { id, content: 'hi', sender_cid: ME, recipient_cid: PEER, timestamp, index: timestamp, status: 'sent' } as P2PMessage;
}

describe('a stored conversation after a reload', () => {
  beforeEach(() => { stored.list = []; });

  it('is listed, with the agent\'s newest time and unread count', async () => {
    stored.list = [metadata()];
    const m: ConversationManager = manager();
    await m.loadFromStorage();

    const listed: ListedConversation[] = listedConversations(m.getAllConversations(), ME);
    expect(listed, 'a conversation with 12 stored messages was not listed').toEqual([{ peerCid: PEER, lastMessageTime: 1700, unread: 2 }]);
  });

  it('is not listed when it holds no messages, as one made by merely opening a chat', async () => {
    const m: ConversationManager = manager();
    m.getOrCreateConversation(PEER, 'ada');
    expect(listedConversations(m.getAllConversations(), ME)).toEqual([]);
  });

  it('never lists your own conversation, which is the scratchpad', async () => {
    stored.list = [metadata({ peerCid: ME })];
    const m: ConversationManager = manager();
    await m.loadFromStorage();
    expect(listedConversations(m.getAllConversations(), ME)).toEqual([]);
  });

  it('keeps the messages a window holds when the loader runs again (a resync)', async () => {
    stored.list = [metadata()];
    const m: ConversationManager = manager();
    await m.loadFromStorage();
    await m.holdInMemory(PEER, message('live', 1800));

    await m.loadFromStorage();

    expect(m.getConversation(PEER)?.messages.map((x: P2PMessage) => x.id), 'the resync emptied the window').toEqual(['live']);
  });

  it('counts a message held live, so a first message lists the conversation at once', async () => {
    const m: ConversationManager = manager();
    await m.holdInMemory(PEER, message('first', 1900));
    expect(listedConversations(m.getAllConversations(), ME)).toEqual([{ peerCid: PEER, lastMessageTime: 1900, unread: 0 }]);
  });

  it('is dropped from the list by clearing its history', async () => {
    stored.list = [metadata()];
    const m: ConversationManager = manager();
    await m.loadFromStorage();
    m.clearMessages(PEER);
    expect(listedConversations(m.getAllConversations(), ME)).toEqual([]);
  });
});
