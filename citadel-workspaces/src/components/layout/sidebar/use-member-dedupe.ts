/**
 * The sidebar's one row per person (member-dedupe.ts), over what the page knows: the members list,
 * the direct chats, and the room the sidebar has (use-sidebar-room.ts). Gives the members to list,
 * the chats to list, the unread count a member row carries when its chat is listed there, and
 * whether member rows are drawn as thin as chat rows (once anyone moved down to Conversations).
 */
import { useEffect, useMemo, useRef, type MutableRefObject, type RefObject } from 'react';
import type { ConversationPeer } from '@/hooks/use-conversation-peers';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { planDedupe, roomInRows, type DedupePlan } from './member-dedupe';
import { MEMBERS_TO_SHOW } from './MemberListItems';
import { useSidebarRoom, type SidebarRoom } from './use-sidebar-room';

export interface MemberDedupe {
  readonly members: WorkspaceMember[];
  readonly chats: ConversationPeer[];
  /** A member listed with their chat's unread count; undefined for anyone else. */
  readonly unreadOf: (username: string) => number | undefined;
  readonly compact: boolean;
}

export function useMemberDedupe(members: WorkspaceMember[], chats: ConversationPeer[], inside: RefObject<HTMLElement>): MemberDedupe {
  const room: SidebarRoom | null = useSidebarRoom(inside);
  const movedNow: MutableRefObject<number> = useRef<number>(0);
  const result: MemberDedupe & { readonly moved: number } = useMemo((): MemberDedupe & { readonly moved: number } => {
    const plan: DedupePlan = planDedupe({
      members: members.map((m: WorkspaceMember) => m.username),
      shown: MEMBERS_TO_SHOW,
      chats: chats.map((c: ConversationPeer) => c.peerUsername),
      // Until the sidebar is measured nobody moves: they stay at the top, where they are seen.
      room: room === null ? 0 : roomInRows(room.slackPx, movedNow.current, room.rowPx),
    });
    const unread: Map<string, number> = new Map(chats.filter((c: ConversationPeer) => plan.kept.has(c.peerUsername)).map((c: ConversationPeer) => [c.peerUsername, c.unreadCount]));
    return {
      members: members.filter((m: WorkspaceMember) => !plan.moved.has(m.username)),
      chats: chats.filter((c: ConversationPeer) => !plan.kept.has(c.peerUsername)),
      unreadOf: (username: string): number | undefined => unread.get(username),
      compact: plan.moved.size > 0,
      moved: plan.moved.size,
    };
  }, [members, chats, room]);
  // The next measurement counts the rows moved now (roomInRows), once they are drawn.
  useEffect((): void => { movedNow.current = result.moved; }, [result.moved]);
  return result;
}
