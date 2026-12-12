/**
 * What Home's catch-up strip reads and what choosing an item does. The unread counts are the ones
 * the sidebar's rows show, from the same hooks; opening goes through the same openers the sidebar
 * uses, so an unsaved edit is asked about first.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useRegisteredPeers } from '@/hooks/use-registered-peers';
import { useConversationPeers, type ConversationPeer } from '@/hooks/use-conversation-peers';
import { useGroupConversations } from '@/hooks/use-group-conversations';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { useOpenConversation } from '@/components/layout/sidebar/use-open-conversation';
import { rosterDisplayName } from '@/lib/roster-display-name';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { appTabKey } from '@/lib/node-tabs/tab-list';
import { askForTab } from '@/lib/node-tabs/tab-memory';
import type { CatchUpTarget, UnreadChat, UnreadGroup } from '@/lib/home/catch-up';

export interface Unread {
  readonly chats: readonly UnreadChat[];
  readonly groups: readonly UnreadGroup[];
}

export function useUnread(): Unread {
  const { state } = useWorkspace();
  const { registeredPeers } = useRegisteredPeers();
  const { peersWithConversations } = useConversationPeers({ registeredPeers });
  const { groups } = useGroupConversations();
  const chats: UnreadChat[] = useMemo((): UnreadChat[] => peersWithConversations.map((c: ConversationPeer): UnreadChat => ({
    cid: BigInt(c.peerCid), peerUsername: c.peerUsername, name: rosterDisplayName(state.members, c.peerUsername) ?? c.peerDisplayName,
    unreadCount: c.unreadCount, lastMessageTime: c.lastMessageTime,
  })), [peersWithConversations, state.members]);
  return { chats, groups };
}

export function useCatchUpOpener(): (target: CatchUpTarget) => void {
  const openConversation: (cid: string, username: string) => Promise<void> = useOpenConversation();
  const navigate: GuardedNavigate = useGuardedNavigate();
  const select: SelectNode = useSelectNode();
  return (target: CatchUpTarget): void => {
    if (target.kind === 'person') void openConversation(target.cid.toString(), target.username);
    else if (target.kind === 'group') void navigate(`/groups/${target.id}`);
    else {
      // The space's Calendar: remembered for a space not on screen, opened now in one that is.
      askForTab(target.nodeId, appTabKey(CALENDAR_APP_ID));
      void select(target.nodeId);
    }
  };
}
