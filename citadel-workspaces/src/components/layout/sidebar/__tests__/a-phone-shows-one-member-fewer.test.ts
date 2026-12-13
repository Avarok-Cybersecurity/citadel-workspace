/**
 * On a phone the sidebar shows four members before "View all", on a desktop five: the drawer's
 * first screen holds Home, Files and Apps, the spaces and the members, and still reaches
 * Conversations (checks-sidebar-edge.mjs `theDrawerReachesConversations`).
 */
import { describe, expect, it } from 'vitest';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { membersToShow, sidebarPeople } from '../use-member-dedupe';

const roster = (n: number): WorkspaceMember[] =>
  Array.from({ length: n }, (_: unknown, i: number) => ({ id: `m${i}`, username: `m${i}`, displayName: `M ${i}` }) as unknown as WorkspaceMember);

const shown = (phone: boolean): number =>
  sidebarPeople({ members: roster(12), contacts: [], chats: [], groups: [], currentUsername: 'm0', selfCid: null }, membersToShow(phone)).members.length;

describe('members shown before "View all"', () => {
  it('are four on a phone and five on a desktop, with every member still in the full list', () => {
    expect([shown(true), shown(false)]).toEqual([4, 5]);
    expect(sidebarPeople({ members: roster(12), contacts: [], chats: [], groups: [], currentUsername: 'm0', selfCid: null }, membersToShow(true)).allMembers).toHaveLength(12);
  });
});
