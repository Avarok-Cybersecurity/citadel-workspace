/**
 * Which conversations are listed, and how recent each is: one rule for every list that shows them
 * (the sidebar, through use-conversation-peers, and P2PPeerList).
 *
 * A conversation exists when the agent has stored a message in it, so its existence and recency come
 * from the agent's counts (`totalMessageCount`, `newestMessageTimestamp`), never from the in-memory
 * window: after a reload that window is empty, and reading it dropped every real conversation from
 * the list until someone wrote in it.
 */
import type { P2PConversation } from './p2p-types';
import { isSelfConversation } from '../scratchpad/self-conversation';

export interface ListedConversation {
  readonly peerCid: bigint;
  readonly lastMessageTime: number;
  readonly unread: number;
}

/** Every conversation with at least one message, your own (the scratchpad) excluded. Unordered. */
export function listedConversations(conversations: readonly P2PConversation[], selfCid: bigint | null): ListedConversation[] {
  return conversations
    .filter((c: P2PConversation): boolean => c.totalMessageCount > 0 && !isSelfConversation(selfCid, c.peerCid))
    .map((c: P2PConversation): ListedConversation => ({ peerCid: c.peerCid, lastMessageTime: c.newestMessageTimestamp, unread: c.unreadCount }));
}
