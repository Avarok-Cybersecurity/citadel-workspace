/**
 * The member list has two openers and one answer: the sidebar's "View all" hands over the rows it
 * already draws, the top bar's faces hand over a roster, and both show the same people in the same
 * order with the same unread counts and presence.
 *
 * The sidebar's rows are there at once: a list that opened without them would reorder under the
 * reader when the agent answered.
 *
 * Real: the dialog, its rows, the planner. Stood in, as I/O: the contacts, conversations and tab
 * identity hooks, the permission request, the pause store, the session lookups, the workspace state.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ConversationPeer } from '@/hooks/use-conversation-peers';
import type { RegisteredPeer } from '@/hooks/use-registered-peers';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import type { TabIdentity } from '@/lib/tab-identity';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { membersToShow, sidebarPeople, type MemberRow } from '@/components/layout/sidebar/use-member-dedupe';

const ME: bigint = 1n;
const CONTACTS: RegisteredPeer[] = [
  { cid: '7', username: 'bob', displayName: 'Bob', isOnline: true, isConnected: true, connectionPath: null },
  { cid: '8', username: 'zoe', displayName: 'Zoe', isOnline: false, isConnected: false, connectionPath: null },
];
const CHATS: ConversationPeer[] = [
  { peerCid: '7', peerUsername: 'bob', peerDisplayName: 'Bob', isOnline: true, isConnected: true, connectionPath: null, unreadCount: 0, lastMessageTime: 900 },
  { peerCid: '8', peerUsername: 'zoe', peerDisplayName: 'Zoe', isOnline: false, isConnected: false, connectionPath: null, unreadCount: 3, lastMessageTime: 100 },
];
const contactsAsked: Mock<() => { registeredPeers: RegisteredPeer[] }> = vi.fn(() => ({ registeredPeers: CONTACTS }));

vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): { registeredPeers: RegisteredPeer[] } => contactsAsked() }));
vi.mock('@/hooks/use-conversation-peers', () => ({ useConversationPeers: (): { peersWithConversations: ConversationPeer[] } => ({ peersWithConversations: CHATS }) }));
vi.mock('@/hooks/use-tab-identity', () => ({ useTabIdentity: (): TabIdentity => ({ username: 'me', cid: ME }) }));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }),
}));
vi.mock('@/lib/p2p-pause', () => ({
  peerPauseStore: { status: async (): Promise<string> => 'active', subscribe: (): (() => void) => (): void => {} },
}));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => ME }));
vi.mock('@/lib/connection', () => ({ connectionManager: { getConnectionInfo: (): { cid: bigint } => ({ cid: ME }) } }));
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: (): { state: Record<string, unknown> } => ({ state: { nodes: {}, members: [], currentUser: { username: 'me' }, workspace: { name: 'Bench' } } }),
}));

const reachable: { value: boolean } = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/websocket-service', async (original: () => Promise<Record<string, unknown>>) => ({
  ...(await original()), websocketService: { canSendRequests: (): boolean => reachable.value },
}));

import { NodeMembersDialog } from '../NodeMembersDialog';

const member = (username: string, displayName: string): WorkspaceMember =>
  ({ id: username, username, displayName, isOnline: null, banned: false, roleId: 'member' }) as WorkspaceMember;
const ROSTER: readonly WorkspaceMember[] = [member('ann', 'Ann'), member('bob', 'Bob'), member('me', 'Me'), member('zoe', 'Zoe')];

type People = Parameters<typeof NodeMembersDialog>[0]['people'];
function open(people: People, isOpen: boolean): void {
  render(
    <MemoryRouter><TooltipProvider><ConfirmDialogProvider>
      <NodeMembersDialog open={isOpen} onOpenChange={() => undefined} nodeId={null} people={people} title="Members" />
    </ConfirmDialogProvider></TooltipProvider></MemoryRouter>,
  );
}

/** What each row says and what finds it, in order. */
function listed(): (string | null)[][] {
  return screen.getAllByTestId(/^all-members-open-/).map((el: HTMLElement) => [
    el.getAttribute('data-testid'), el.getAttribute('aria-label'), el.getAttribute('data-peer-cid'), el.getAttribute('data-contact'), el.querySelector('[data-testid^="all-members-unread-"]')?.textContent ?? null,
  ]);
}

const EXPECTED: (string | null)[][] = [
  ['all-members-open-me', 'Open your scratchpad', '1', null, null],
  ['all-members-open-zoe', 'Message Zoe, Offline', '8', 'true', '3 unread messages'],
  ['all-members-open-bob', 'Message Bob, Connected', '7', 'true', null],
  ['all-members-open-ann', 'Message Ann', null, null, null],
];

it('counts the reader among those online while their session is up, and nobody it cannot see', () => {
  // Live audit D17: "6 members, 0 online", read by somebody who was online.
  open({ members: ROSTER }, true);
  expect(screen.getByTestId('node-members-whose').textContent).toBe('Bench: 4 members, 1 online');
  cleanup();
  reachable.value = false;
  open({ members: ROSTER }, true);
  expect(screen.getByTestId('node-members-whose').textContent).toBe('Bench: 4 members, 0 online');
  reachable.value = true;
});

afterEach((): void => { cleanup(); contactsAsked.mockClear(); });

describe('the member list', () => {
  it('shows the sidebar\'s rows at once, without asking for the contacts again', () => {
    const rows: readonly MemberRow[] = sidebarPeople({ members: ROSTER, contacts: CONTACTS, chats: CHATS, groups: [], currentUsername: 'me', selfCid: ME }, membersToShow(false)).allMembers;
    open({ rows, contacts: CONTACTS }, true);
    expect(listed()).toEqual(EXPECTED);
    expect(contactsAsked).not.toHaveBeenCalled();
  });

  it('works out the same list from the top bar\'s roster', async () => {
    open({ members: ROSTER }, true);
    await waitFor((): void => expect(listed()).toEqual(EXPECTED));
    expect(contactsAsked).toHaveBeenCalled();
  });

  it('says under the title whose members they are, and how many', async () => {
    open({ members: ROSTER }, true);
    await waitFor((): void => expect(screen.getByTestId('node-members-whose')).toHaveTextContent(/^Bench: 4 members, \d online$/));
  });

  it('asks for nothing while it is closed', () => {
    open({ members: ROSTER }, false);
    expect(screen.queryByTestId('node-members-dialog')).toBeNull();
    expect(contactsAsked).not.toHaveBeenCalled();
  });
});
