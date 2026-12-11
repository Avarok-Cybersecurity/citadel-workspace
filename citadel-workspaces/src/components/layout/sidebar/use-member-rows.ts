/**
 * A level's members as the sidebar's rows (use-member-dedupe.ts), for a caller that holds only the
 * roster: the top bar's member list. Same planner, so the same order, unread counts and presence.
 *
 * It asks the agent for your contacts, so mount it only while the rows are on screen. The sidebar
 * already holds all of this and hands its rows over instead.
 */
import { connectionManager } from '@/lib/connection';
import { selfCid, type TabIdentity } from '@/lib/tab-identity';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { useConversationPeers } from '@/hooks/use-conversation-peers';
import { useRegisteredPeers, type RegisteredPeer } from '@/hooks/use-registered-peers';
import type { GroupConversation } from '@/types/group';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { useSidebarPeople, type MemberRow } from './use-member-dedupe';

export interface MemberRows {
  readonly rows: readonly MemberRow[];
  readonly contacts: RegisteredPeer[];
}

/** Groups are placed under Conversations and change nothing about a member's row. */
const NO_GROUPS: readonly GroupConversation[] = [];

export function useMemberRows(members: readonly WorkspaceMember[], currentUsername: string | undefined): MemberRows {
  const { registeredPeers } = useRegisteredPeers();
  const { peersWithConversations } = useConversationPeers({ registeredPeers });
  const me: TabIdentity | null = useTabIdentity();
  const { allMembers } = useSidebarPeople({
    members, contacts: registeredPeers, chats: peersWithConversations, groups: NO_GROUPS,
    currentUsername, selfCid: selfCid(me, connectionManager.getConnectionInfo()) ?? null,
  });
  return { rows: allMembers, contacts: registeredPeers };
}
