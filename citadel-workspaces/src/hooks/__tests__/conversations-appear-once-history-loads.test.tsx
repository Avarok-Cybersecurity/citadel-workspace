/**
 * The sidebar lists your conversations once their history has loaded.
 *
 * Found live (2026-09-29): with a long DM history on screen, the sidebar's CONVERSATIONS section
 * said "No conversations yet". The list must fill in on `p2p:messages-loaded`.
 *
 * This test once stood in a messenger that, on "history loaded", supplied a conversation holding a
 * message. The real loader never produces that shape: it builds each stored conversation with an
 * empty message window (conversation-manager.ts), so the test passed while the sidebar stayed empty
 * after every reload. The conversations here come from the real ConversationManager's loader.
 *
 * Real: the hook, the event bus, ConversationManager and its loader. Stood in: the agent's store
 * (agent I/O), and the messenger singleton's construction (it binds the agent socket) -- it hands
 * out the real manager's conversations. Session and presence services are agent I/O too.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import type { ConversationMetadata } from '@/lib/p2p/p2p-types';

const ME: bigint = 7n;
const stored: { list: ConversationMetadata[] } = { list: [] };

vi.mock('@/lib/p2p/message-pagination-store', () => ({
  messagePaginationStore: { loadAllMetadata: async (): Promise<ConversationsHeld> => ({ conversations: stored.list, withInstalledAgent: [] }) },
}));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => ME }));
vi.mock('@/lib/connection', () => ({ connectionManager: { getConnectionInfo: (): { cid: bigint } => ({ cid: ME }) } }));
vi.mock('@/lib/p2p-auto-connect-service', () => ({
  p2pAutoConnectService: {
    peerOnlineStatus: (): boolean => false,
    isPeerConnectedForSession: (): boolean => false,
    getPeerConnectionInfo: (): null => null,
  },
}));

const { ConversationManager } = await import('@/lib/p2p/conversation-manager');
const manager: InstanceType<typeof ConversationManager> = new ConversationManager({ getCurrentCid: async () => ME, maxMessagesPerConversation: 100, maxQueueSize: 100 });
vi.mock('@/lib/p2p', () => ({
  P2PMessengerManager: { getInstance: (): { getAllConversations: () => unknown[] } => ({ getAllConversations: () => manager.getAllConversations() }) },
}));

import { useConversationPeers } from '../use-conversation-peers';
import type { ConversationsHeld } from '@/lib/agent-conversations/requests';

const PEER: bigint = 8971774964460040856n;

describe('the sidebar conversation list after a reload', () => {
  it('fills in when the stored history finishes loading', async () => {
    const registeredPeers: { cid: string; username: string; isOnline: boolean }[] = [{ cid: PEER.toString(), username: 'tbraun96', isOnline: false }];
    const { result } = renderHook(() => useConversationPeers({ registeredPeers } as never));
    await waitFor(() => expect(result.current.conversationsLoaded).toBe(true));
    expect(result.current.peersWithConversations).toEqual([]);

    stored.list = [{
      peerCid: PEER, ownerCid: ME, peerUsername: 'tbraun96', totalMessageCount: 40, oldestMessageTimestamp: 10,
      newestMessageTimestamp: 1700, latestPage: 0, messagesPerPage: 50, unreadCount: 3, lastMessageIndex: 40, lastUpdated: 1700,
    }];
    await manager.loadFromStorage();
    act((): void => { eventEmitter.emit('p2p:messages-loaded'); });

    await waitFor(() => expect(result.current.peersWithConversations.map((c) => [c.peerUsername, c.lastMessageTime, c.unreadCount])).toEqual([['tbraun96', 1700, 3]]));
  });
});
