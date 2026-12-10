/**
 * One row per person in the sidebar (owner-approved design, revision 2).
 *
 * A member of the selected node is listed once, in Members, and that row carries their chat state.
 * Conversations lists everything else: direct chats with people who are not members here, groups,
 * and, last, contacts who are not members and have never been messaged. People are joined on CID
 * (bigint), never on a name: two accounts can share a display name.
 *
 * Members, by the first key that differs: you; unread before none; newest message first (no chat
 * last); roster order. Shown: you, every row with unread, then the next rows up to `cap`.
 *
 * Conversations, by the first key that differs: unread before none; a conversation before a contact
 * with no messages; newest message first; a contact's display name; a direct chat before a group;
 * CID ascending, or group id.
 *
 * Pure: no I/O, no DOM. Replaces a placement measured in sidebar pixels, which moved people between
 * the two lists as the window was resized.
 */

export interface PlannedChat {
  readonly lastMessageTime: number;
  readonly unread: number;
}

export interface SidebarPeopleInput {
  readonly selfCid: bigint | null;
  /** Roster order, as the server sent it. `cid` is undefined for a member nobody can address yet. */
  readonly members: readonly { readonly username: string; readonly cid: bigint | undefined }[];
  readonly contacts: ReadonlyMap<bigint, { readonly displayName: string }>;
  /** From listedConversations: conversations with at least one message. */
  readonly chats: ReadonlyMap<bigint, PlannedChat>;
  readonly groups: readonly { readonly id: string; readonly lastMessageTime: number | undefined; readonly unread: number }[];
  readonly cap: number;
}

export interface MemberRowPlan {
  readonly username: string;
  readonly cid: bigint | undefined;
  readonly isSelf: boolean;
  readonly isContact: boolean;
  readonly chat: PlannedChat | null;
}

export type ConversationRowPlan =
  | { readonly kind: 'peer'; readonly cid: bigint; readonly chat: PlannedChat | null }
  | { readonly kind: 'group'; readonly id: string; readonly chat: PlannedChat | null };

export interface SidebarPeoplePlan {
  /** Every member, in order: the "View all" dialog lists these. */
  readonly allMembers: readonly MemberRowPlan[];
  /** The first rows of `allMembers` the sidebar shows. */
  readonly members: readonly MemberRowPlan[];
  readonly conversations: readonly ConversationRowPlan[];
}

const unreadOf = (chat: PlannedChat | null): number => chat?.unread ?? 0;
const timeOf = (chat: PlannedChat | null): number => chat?.lastMessageTime ?? Number.NEGATIVE_INFINITY;
const byFlag = (a: boolean, b: boolean): number => Number(b) - Number(a);
const byTime = (a: PlannedChat | null, b: PlannedChat | null): number => Math.sign(timeOf(b) - timeOf(a));
const byBigint = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);

function orderMembers(rows: readonly MemberRowPlan[]): MemberRowPlan[] {
  const roster: Map<MemberRowPlan, number> = new Map(rows.map((row: MemberRowPlan, i: number) => [row, i]));
  return [...rows].sort((a: MemberRowPlan, b: MemberRowPlan): number =>
    byFlag(a.isSelf, b.isSelf)
    || byFlag(unreadOf(a.chat) > 0, unreadOf(b.chat) > 0)
    || byTime(a.chat, b.chat)
    || (roster.get(a) ?? 0) - (roster.get(b) ?? 0));
}

function orderConversations(rows: readonly ConversationRowPlan[], nameOf: (cid: bigint) => string): ConversationRowPlan[] {
  const isBareContact = (row: ConversationRowPlan): boolean => row.kind === 'peer' && row.chat === null;
  return [...rows].sort((a: ConversationRowPlan, b: ConversationRowPlan): number =>
    byFlag(unreadOf(a.chat) > 0, unreadOf(b.chat) > 0)
    || byFlag(!isBareContact(a), !isBareContact(b))
    || byTime(a.chat, b.chat)
    || (isBareContact(a) && isBareContact(b) && a.kind === 'peer' && b.kind === 'peer' ? nameOf(a.cid).localeCompare(nameOf(b.cid)) : 0)
    || byFlag(a.kind === 'peer', b.kind === 'peer')
    || (a.kind === 'peer' && b.kind === 'peer' ? byBigint(a.cid, b.cid) : a.kind === 'group' && b.kind === 'group' ? a.id.localeCompare(b.id) : 0));
}

export function planSidebarPeople({ selfCid, members, contacts, chats, groups, cap }: SidebarPeopleInput): SidebarPeoplePlan {
  const seen: Set<bigint> = new Set();
  const memberRows: MemberRowPlan[] = [];
  for (const { username, cid } of members) {
    if (cid !== undefined && seen.has(cid)) continue;
    if (cid !== undefined) seen.add(cid);
    const isSelf: boolean = cid !== undefined && cid === selfCid;
    memberRows.push({
      username, cid, isSelf,
      isContact: cid !== undefined && !isSelf && contacts.has(cid),
      chat: cid === undefined || isSelf ? null : chats.get(cid) ?? null,
    });
  }
  const allMembers: MemberRowPlan[] = orderMembers(memberRows);
  const mustShow: number = allMembers.filter((row: MemberRowPlan) => row.isSelf || unreadOf(row.chat) > 0).length;

  const elsewhere = (cid: bigint): boolean => !seen.has(cid) && cid !== selfCid;
  const peers: Set<bigint> = new Set([...chats.keys(), ...contacts.keys()].filter(elsewhere));
  // Groups first on purpose: the order is the comparator's alone, never the order rows were gathered in.
  const conversations: ConversationRowPlan[] = [
    ...groups.map((g): ConversationRowPlan => ({
      kind: 'group', id: g.id, chat: g.lastMessageTime === undefined && g.unread === 0 ? null : { lastMessageTime: g.lastMessageTime ?? Number.NEGATIVE_INFINITY, unread: g.unread },
    })),
    ...[...peers].map((cid: bigint): ConversationRowPlan => ({ kind: 'peer', cid, chat: chats.get(cid) ?? null })),
  ];
  return {
    allMembers,
    members: allMembers.slice(0, Math.max(cap, mustShow)),
    conversations: orderConversations(conversations, (cid: bigint): string => contacts.get(cid)?.displayName ?? ''),
  };
}
