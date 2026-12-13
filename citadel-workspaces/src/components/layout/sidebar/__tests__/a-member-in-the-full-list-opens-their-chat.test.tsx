/**
 * The sidebar shows the first few members and then "View all N members". Clicking a member opens
 * the chat with them (owner, 2026-10-15) -- in the sidebar it did, in the full list it did not:
 * the rows there had only an actions menu, so anyone past the first few could not be messaged
 * from the members list at all.
 *
 * And a contact past the first five is reached only here (owner-approved design, revision 2: five,
 * then "View all"), so this row carries what the sidebar row carries: their presence, said in the
 * label a screen reader is given, and the attributes a person is found by.
 *
 * Rows are built by the real planner (use-member-dedupe.ts). Stood in: the pause store (agent).
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AllMembersRow } from '../AllMembersRow';
import { membersToShow, sidebarPeople, type MemberRow } from '../use-member-dedupe';
import type { MemberActionBlocks } from '../member-actions-gate';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { RegisteredPeer } from '@/hooks/use-registered-peers';

vi.mock('@/lib/p2p-pause', () => ({
  peerPauseStore: { status: async (): Promise<string> => 'active', subscribe: (): (() => void) => (): void => {} },
}));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => 1n }));

const member: WorkspaceMember = { id: 'bob', username: 'bob', displayName: 'Bob', banned: false, roleId: 'member' } as WorkspaceMember;
const BOB_AS_CONTACT: RegisteredPeer = { cid: '7', username: 'bob', displayName: 'Bob', isOnline: true, isConnected: true, connectionPath: null };
const NO_BLOCKS: MemberActionBlocks = { managePermissions: null, changeRole: null, remove: null };
const noop = (): void => {};

function rowFor(currentUsername: string, contacts: readonly RegisteredPeer[]): MemberRow {
  return sidebarPeople({ members: [member], contacts: [...contacts], chats: [], groups: [], currentUsername, selfCid: null }, membersToShow(false)).allMembers[0];
}

function renderRow(onOpenChat: (() => void) | null, currentUsername: string, contacts: readonly RegisteredPeer[] = []): void {
  render(
    <AllMembersRow row={rowFor(currentUsername, contacts)} currentUsername={currentUsername} blocks={NO_BLOCKS} nameOfLevel={(id: string): string => id}
      onManagePermissions={noop} onEditMember={noop} onRemoveMember={noop} onOpenFiles={null} onOpenChat={onOpenChat} />,
  );
}

describe('a member in the "all members" list', () => {
  it('opens the chat with them when clicked', async () => {
    const open: Mock<() => void> = vi.fn();
    renderRow(open, 'alice');
    await userEvent.click(screen.getByRole('button', { name: 'Message Bob' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is not a way to message yourself', () => {
    renderRow(null, 'bob');
    expect(screen.getByTestId('all-members-open-bob')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Message Bob' })).toBeNull();
  });

  it('says a contact\'s presence and carries what finds them, as their sidebar row does', async () => {
    renderRow(noop, 'alice', [BOB_AS_CONTACT]);
    const open: HTMLElement = await screen.findByRole('button', { name: 'Message Bob, Connected' });
    expect(open).toHaveAttribute('data-peer-cid', '7');
    expect(open).toHaveAttribute('data-peer-username', 'bob');
    expect(open).toHaveAttribute('data-contact', 'true');
    expect(screen.getByTestId('peer-presence-dot')).toBeInTheDocument();
  });

  it('claims no presence and no contact for someone who is not one', () => {
    renderRow(noop, 'alice');
    expect(screen.getByTestId('all-members-open-bob')).not.toHaveAttribute('data-contact');
    expect(screen.queryByTestId('peer-presence-dot')).toBeNull();
  });
});
