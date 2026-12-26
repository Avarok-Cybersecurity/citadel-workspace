/**
 * A level's member list is everyone's; an administrator also finds, under it, the way to everyone in
 * the workspace and their roles (Settings, Members and roles). Choosing it closes the list and asks
 * for that section. A member is offered no such thing.
 *
 * Real: the dialog and the request store. Stood in, as I/O: the contacts, conversations and tab
 * identity hooks, the permission answer (set by each test), the pause store, the session lookups,
 * the workspace state.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { settingsRequest } from '@/lib/settings-request';

const answer: { allowed: boolean } = { allowed: true };
vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): { registeredPeers: never[] } => ({ registeredPeers: [] }) }));
vi.mock('@/hooks/use-conversation-peers', () => ({ useConversationPeers: (): { peersWithConversations: never[] } => ({ peersWithConversations: [] }) }));
vi.mock('@/hooks/use-tab-identity', () => ({ useTabIdentity: (): { username: string; cid: bigint } => ({ username: 'me', cid: 1n }) }));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: answer.allowed, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }),
}));
vi.mock('@/lib/p2p-pause', () => ({ peerPauseStore: { status: async (): Promise<string> => 'active', subscribe: (): (() => void) => (): void => {} } }));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => 1n }));
vi.mock('@/lib/connection', () => ({ connectionManager: { getConnectionInfo: (): { cid: bigint } => ({ cid: 1n }) } }));
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: (): { state: Record<string, unknown> } => ({ state: { nodes: {}, members: [], currentUser: { username: 'me' }, workspace: { name: 'Bench' } } }),
}));

import { NodeMembersDialog } from '../NodeMembersDialog';

const ROSTER: readonly WorkspaceMember[] = [{ id: 'ann', username: 'ann', displayName: 'Ann', isOnline: null, banned: false, roleId: 'member' } as WorkspaceMember];

function open(onOpenChange: Mock): void {
  render(
    <MemoryRouter><TooltipProvider><ConfirmDialogProvider>
      <NodeMembersDialog open onOpenChange={onOpenChange} nodeId={null} people={{ members: ROSTER }} title="Members" />
    </ConfirmDialogProvider></TooltipProvider></MemoryRouter>,
  );
}

afterEach((): void => { cleanup(); settingsRequest.set(null); answer.allowed = true; });

describe('a level\'s member list', () => {
  it('leads an administrator to everyone and their roles, and closes', async () => {
    const onOpenChange: Mock = vi.fn();
    open(onOpenChange);
    await userEvent.click(screen.getByRole('button', { name: 'See everyone and their roles' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(settingsRequest.get()).toBe('members');
  });

  it('offers a member no way to administration', () => {
    answer.allowed = false;
    open(vi.fn());
    expect(screen.getByTestId('node-members-dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See everyone and their roles' })).toBeNull();
  });
});
