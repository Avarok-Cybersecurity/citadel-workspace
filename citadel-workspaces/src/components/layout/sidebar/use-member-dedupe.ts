/**
 * The sidebar's one row per person (member-dedupe.ts), over what the page knows: the node's members,
 * your contacts, your direct chats and your groups. CIDs arrive as strings from the hooks and become
 * bigints here, once; past this point people are matched on CID alone.
 *
 * A member's CID is the one opening their chat would use (member-chat-target.ts): yours for your own
 * row, a contact's, else the agent's listing of workspace peers. A member none of those can address
 * is a plain row, and cannot be anyone else's duplicate.
 */
import { useMemo } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';
import type { P2pPathReport } from 'citadel-workspace-client-ts';
import type { ConversationPeer } from '@/hooks/use-conversation-peers';
import type { RegisteredPeer } from '@/hooks/use-registered-peers';
import type { GroupConversation } from '@/types/group';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { workspacePeerNamed } from '@/lib/workspace-peers';
import { memberChatTarget, type MemberChatTarget } from './member-chat-target';
import { planSidebarPeople, type ConversationRowPlan, type MemberRowPlan, type PlannedChat, type SidebarPeoplePlan } from './member-dedupe';

/**
 * Members shown before "View all". One fewer on a phone (the sidebar's own breakpoint, useIsMobile),
 * so the drawer's first screen still reaches Conversations under Home, Files and Apps.
 */
const MEMBERS_TO_SHOW: Readonly<{ phone: number; desktop: number }> = { phone: 4, desktop: 5 };

export function membersToShow(phone: boolean): number {
  return phone ? MEMBERS_TO_SHOW.phone : MEMBERS_TO_SHOW.desktop;
}

export interface MemberRow {
  readonly member: WorkspaceMember;
  readonly cid: bigint | undefined;
  readonly isSelf: boolean;
  /** Set when they are your contact: the row then shows presence and offers Pause/Resume. */
  readonly contact: RegisteredPeer | undefined;
  readonly unread: number;
}

/** A person's row under Conversations: what PausablePeerRow draws. */
export interface PeerRowData {
  readonly cid: bigint;
  readonly username: string;
  readonly displayName: string;
  readonly isOnline: boolean | null;
  readonly isConnected: boolean | null;
  readonly connectionPath: P2pPathReport | null;
  readonly unreadCount?: number;
  readonly isContact: boolean;
}

export type ConversationRow = { readonly kind: 'peer'; readonly peer: PeerRowData } | { readonly kind: 'group'; readonly group: GroupConversation };

export interface SidebarPeople {
  /** The member rows the sidebar shows. */
  readonly members: readonly MemberRow[];
  /** Every member in the same order: the "View all" dialog. */
  readonly allMembers: readonly MemberRow[];
  readonly conversations: readonly ConversationRow[];
}

interface SidebarPeopleSources {
  readonly members: readonly WorkspaceMember[];
  readonly contacts: readonly RegisteredPeer[];
  readonly chats: readonly ConversationPeer[];
  readonly groups: readonly GroupConversation[];
  readonly currentUsername: string | undefined;
  readonly selfCid: bigint | null;
}

function memberCid(username: string, sources: SidebarPeopleSources): bigint | undefined {
  const target: MemberChatTarget = memberChatTarget(username, sources.currentUsername, sources.contacts, (name: string) => workspacePeerNamed(name)?.cid);
  if (target?.kind === 'conversation') return target.cid;
  if (target?.kind === 'scratchpad') return sources.selfCid ?? undefined;
  return undefined;
}

function chatRow(cid: bigint, c: ConversationPeer, isContact: boolean): PeerRowData {
  return { isContact, cid, username: c.peerUsername, displayName: c.peerDisplayName, isOnline: c.isOnline, isConnected: c.isConnected, connectionPath: c.connectionPath, unreadCount: c.unreadCount };
}

export function sidebarPeople(sources: SidebarPeopleSources, cap: number): SidebarPeople {
  const contactByCid: Map<bigint, RegisteredPeer> = new Map(sources.contacts.map((p: RegisteredPeer) => [BigInt(p.cid), p]));
  const chatByCid: Map<bigint, ConversationPeer> = new Map(sources.chats.map((c: ConversationPeer) => [BigInt(c.peerCid), c]));
  const memberByUsername: Map<string, WorkspaceMember> = new Map(sources.members.map((m: WorkspaceMember) => [m.username, m]));
  const groupById: Map<string, GroupConversation> = new Map(sources.groups.map((g: GroupConversation) => [g.id, g]));

  const plan: SidebarPeoplePlan = planSidebarPeople({
    selfCid: sources.selfCid,
    members: sources.members.map((m: WorkspaceMember) => ({ username: m.username, cid: memberCid(m.username, sources) })),
    contacts: contactByCid,
    chats: new Map([...chatByCid].map(([cid, c]: [bigint, ConversationPeer]): [bigint, PlannedChat] => [cid, { lastMessageTime: c.lastMessageTime ?? 0, unread: c.unreadCount }])),
    groups: sources.groups.map((g: GroupConversation) => ({ id: g.id, lastMessageTime: g.lastMessageTime, unread: g.unreadCount })),
    cap,
  });

  const memberRow = (row: MemberRowPlan): MemberRow => ({
    member: memberByUsername.get(row.username) as WorkspaceMember,
    cid: row.cid,
    // Your own row is yours before the tab's CID is known too: no menu on it, ever.
    isSelf: row.isSelf || row.username === sources.currentUsername,
    contact: row.isContact && row.cid !== undefined ? contactByCid.get(row.cid) : undefined,
    unread: row.chat?.unread ?? 0,
  });
  const conversationRow = (row: ConversationRowPlan): ConversationRow => {
    if (row.kind === 'group') return { kind: 'group', group: groupById.get(row.id) as GroupConversation };
    const chat: ConversationPeer | undefined = chatByCid.get(row.cid);
    if (chat !== undefined) return { kind: 'peer', peer: chatRow(row.cid, chat, contactByCid.has(row.cid)) };
    const contact: RegisteredPeer = contactByCid.get(row.cid) as RegisteredPeer;
    return { kind: 'peer', peer: { isContact: true, cid: row.cid, username: contact.username, displayName: contact.displayName, isOnline: contact.isOnline, isConnected: contact.isConnected, connectionPath: contact.connectionPath } };
  };
  return { members: plan.members.map(memberRow), allMembers: plan.allMembers.map(memberRow), conversations: plan.conversations.map(conversationRow) };
}

export function useSidebarPeople(sources: SidebarPeopleSources): SidebarPeople {
  const { members, contacts, chats, groups, currentUsername, selfCid } = sources;
  const cap: number = membersToShow(useIsMobile());
  return useMemo(
    () => sidebarPeople({ members, contacts, chats, groups, currentUsername, selfCid }, cap),
    [members, contacts, chats, groups, currentUsername, selfCid, cap],
  );
}
