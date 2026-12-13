/**
 * The rows MemberListItems draws for a plain roster -- no contacts, chats or groups -- built by the
 * real planner (use-member-dedupe.ts), so a test cannot hand the list a shape production never makes.
 */
import type { WorkspaceMember } from '@/types/workspace-entities';
import { membersToShow, sidebarPeople, type MemberRow, type SidebarPeople } from '../use-member-dedupe';

export function memberListRows(members: readonly WorkspaceMember[], currentUsername: string): { rows: readonly MemberRow[]; total: number; activePeerCid: null } {
  // No tab CID: a roster test is about rows, not about who is signed in (your row is still found by username).
  const people: SidebarPeople = sidebarPeople({ members, contacts: [], chats: [], groups: [], currentUsername, selfCid: null }, membersToShow(false));
  return { rows: people.members, total: people.allMembers.length, activePeerCid: null };
}
