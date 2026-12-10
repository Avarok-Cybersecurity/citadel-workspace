/**
 * The sidebar lists each person once (member-dedupe.ts, owner-approved design revision 2): a member
 * of the selected node in Members, carrying their chat; everyone else in Conversations. Joined on
 * CID, never on a name.
 */
import { describe, expect, it } from 'vitest';
import { planSidebarPeople, type ConversationRowPlan, type MemberRowPlan, type PlannedChat, type SidebarPeopleInput, type SidebarPeoplePlan } from '../member-dedupe';

const ME: bigint = 1n;
const ALEJANDRO: bigint = 2n;
const JOHN: bigint = 3n;
const MOBILE: bigint = 4n;

/** The screenshot: four members, two of them with message history, nobody unread. */
const SCREENSHOT: SidebarPeopleInput = {
  selfCid: ME,
  members: [
    { username: 'tbraun', cid: ME }, { username: 'john', cid: JOHN },
    { username: 'alejandro', cid: ALEJANDRO }, { username: 'tbraun-mobile', cid: MOBILE },
  ],
  contacts: new Map([[JOHN, { displayName: 'John Doe' }], [ALEJANDRO, { displayName: 'Alejandro Torres' }], [MOBILE, { displayName: 'Thomas Braun (Mobile)' }]]),
  chats: new Map<bigint, PlannedChat>([[ALEJANDRO, { lastMessageTime: 900, unread: 0 }], [MOBILE, { lastMessageTime: 500, unread: 0 }]]),
  groups: [],
  cap: 5,
};

const names = (rows: readonly MemberRowPlan[]): string[] => rows.map((r: MemberRowPlan) => r.username);
const keys = (rows: readonly ConversationRowPlan[]): string[] => rows.map((r: ConversationRowPlan) => (r.kind === 'peer' ? `peer:${r.cid}` : `group:${r.id}`));

function roster(n: number): SidebarPeopleInput['members'] {
  return Array.from({ length: n }, (_: unknown, i: number) => ({ username: `m${i}`, cid: BigInt(100 + i) }));
}

describe('one row per person', () => {
  it('lists the screenshot\'s people once each: you, then the chats by recency, then the rest', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople(SCREENSHOT);
    expect(names(plan.members)).toEqual(['tbraun', 'alejandro', 'tbraun-mobile', 'john']);
    expect(plan.conversations).toEqual([]);
    expect(plan.members.find((r: MemberRowPlan) => r.username === 'alejandro')?.chat).toEqual({ lastMessageTime: 900, unread: 0 });
    expect(plan.members[0].isSelf).toBe(true);
    expect(plan.members[0].isContact).toBe(false);
  });

  it('puts unread above recency, and recency above roster order', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({
      ...SCREENSHOT,
      chats: new Map<bigint, PlannedChat>([[ALEJANDRO, { lastMessageTime: 900, unread: 0 }], [MOBILE, { lastMessageTime: 500, unread: 3 }]]),
    });
    expect(names(plan.members)).toEqual(['tbraun', 'tbraun-mobile', 'alejandro', 'john']);
  });

  it('keeps you first even when another member has unread', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, members: [...SCREENSHOT.members].reverse(), chats: new Map([[JOHN, { lastMessageTime: 1, unread: 9 }]]) });
    expect(names(plan.members).slice(0, 2)).toEqual(['tbraun', 'john']);
  });

  it('falls back to roster order among members with no chat', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, selfCid: 999n, chats: new Map() });
    expect(names(plan.members)).toEqual(['tbraun', 'john', 'alejandro', 'tbraun-mobile']);
  });

  it('shows five of forty, but never cuts a row with unread', () => {
    const members: SidebarPeopleInput['members'] = roster(40);
    const chats: Map<bigint, PlannedChat> = new Map(Array.from({ length: 7 }, (_: unknown, i: number): [bigint, PlannedChat] => [BigInt(130 + i), { lastMessageTime: i, unread: 1 }]));
    const capped: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, selfCid: 100n, members, chats: new Map(), contacts: new Map() });
    expect(capped.members).toHaveLength(5);
    expect(capped.allMembers).toHaveLength(40);

    const unread: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, selfCid: 100n, members, chats, contacts: new Map() });
    expect(unread.members, 'you and all seven unread rows are shown').toHaveLength(8);
    expect(unread.allMembers.slice(unread.members.length).every((r: MemberRowPlan) => (r.chat?.unread ?? 0) === 0)).toBe(true);
  });

  it('keeps two accounts with the same display name as two rows', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({
      ...SCREENSHOT,
      members: [{ username: 'tbraun', cid: ME }, { username: 'sam-a', cid: 50n }],
      contacts: new Map([[50n, { displayName: 'Sam' }], [51n, { displayName: 'Sam' }]]),
      chats: new Map([[51n, { lastMessageTime: 3, unread: 0 }]]),
    });
    expect(names(plan.members)).toEqual(['tbraun', 'sam-a']);
    expect(keys(plan.conversations)).toEqual(['peer:51']);
  });

  it('lists a chat with a non-member and a group in Conversations, interleaved by time, contacts with no messages last', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({
      ...SCREENSHOT,
      contacts: new Map([...SCREENSHOT.contacts, [60n, { displayName: 'Zed Kim' }], [61n, { displayName: 'Rosa Lim' }], [62n, { displayName: 'Ana Bell' }]]),
      chats: new Map<bigint, PlannedChat>([...SCREENSHOT.chats, [60n, { lastMessageTime: 100, unread: 0 }]]),
      groups: [{ id: 'design', lastMessageTime: 200, unread: 0 }, { id: 'ops', lastMessageTime: 50, unread: 0 }, { id: 'loud', lastMessageTime: 10, unread: 2 }],
    });
    expect(keys(plan.conversations)).toEqual(['group:loud', 'group:design', 'peer:60', 'group:ops', 'peer:62', 'peer:61']);
  });

  it('puts a group with no messages yet above a contact with no messages', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({
      ...SCREENSHOT, members: [], chats: new Map(),
      contacts: new Map([[80n, { displayName: 'Aaron' }]]),
      groups: [{ id: 'new-group', lastMessageTime: undefined, unread: 0 }],
    });
    expect(keys(plan.conversations)).toEqual(['group:new-group', 'peer:80']);
  });

  it('breaks a tie in time with a direct chat before a group, then by CID', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({
      ...SCREENSHOT, members: [],
      contacts: new Map(),
      chats: new Map<bigint, PlannedChat>([[71n, { lastMessageTime: 5, unread: 0 }], [70n, { lastMessageTime: 5, unread: 0 }]]),
      groups: [{ id: 'g', lastMessageTime: 5, unread: 0 }],
    });
    expect(keys(plan.conversations)).toEqual(['peer:70', 'peer:71', 'group:g']);
  });

  it('gives the same answer whatever order its inputs arrive in', () => {
    const contacts: [bigint, { displayName: string }][] = [[60n, { displayName: 'Same' }], [61n, { displayName: 'Same' }], [JOHN, { displayName: 'John' }]];
    const chats: [bigint, PlannedChat][] = [[62n, { lastMessageTime: 7, unread: 0 }], [63n, { lastMessageTime: 7, unread: 0 }], [ALEJANDRO, { lastMessageTime: 7, unread: 0 }]];
    const groups: SidebarPeopleInput['groups'] = [{ id: 'a', lastMessageTime: 7, unread: 0 }, { id: 'b', lastMessageTime: 7, unread: 0 }];
    const forward: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, contacts: new Map(contacts), chats: new Map(chats), groups });
    const backward: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, contacts: new Map([...contacts].reverse()), chats: new Map([...chats].reverse()), groups: [...groups].reverse() });
    expect(keys(backward.conversations)).toEqual(keys(forward.conversations));
    expect(names(backward.allMembers)).toEqual(names(forward.allMembers));
  });

  it('nobody is in both lists or in neither, over every subset of members, contacts and chats', () => {
    const people: bigint[] = [ME, ALEJANDRO, JOHN, MOBILE];
    for (let mask: number = 0; mask < 1 << 12; mask += 1) {
      const pick = (offset: number): bigint[] => people.filter((_: bigint, i: number) => (mask >> (offset + i)) & 1);
      const members: bigint[] = pick(0);
      const contacts: bigint[] = pick(4).filter((c: bigint) => c !== ME);
      const chats: bigint[] = pick(8).filter((c: bigint) => c !== ME);
      const plan: SidebarPeoplePlan = planSidebarPeople({
        selfCid: ME, cap: 2, groups: [],
        members: members.map((cid: bigint) => ({ username: `u${cid}`, cid })),
        contacts: new Map(contacts.map((cid: bigint) => [cid, { displayName: 'X' }])),
        chats: new Map(chats.map((cid: bigint): [bigint, PlannedChat] => [cid, { lastMessageTime: Number(cid), unread: 0 }])),
      });
      const above: bigint[] = plan.allMembers.map((r: MemberRowPlan) => r.cid as bigint);
      const below: bigint[] = plan.conversations.flatMap((r: ConversationRowPlan) => (r.kind === 'peer' ? [r.cid] : []));
      const everyone: Set<bigint> = new Set([...members, ...contacts, ...chats]);
      expect([...above, ...below].sort(), `mask ${mask}`).toEqual([...everyone].filter((c: bigint) => members.includes(c) || c !== ME).sort());
      expect(new Set([...above, ...below]).size, `mask ${mask}: someone listed twice`).toBe(above.length + below.length);
    }
  });

  it('lists a member nobody can address as a plain row', () => {
    const plan: SidebarPeoplePlan = planSidebarPeople({ ...SCREENSHOT, members: [...SCREENSHOT.members, { username: 'ghost', cid: undefined }] });
    expect(plan.allMembers.find((r: MemberRowPlan) => r.username === 'ghost')).toEqual({ username: 'ghost', cid: undefined, isSelf: false, isContact: false, chat: null });
  });
});
