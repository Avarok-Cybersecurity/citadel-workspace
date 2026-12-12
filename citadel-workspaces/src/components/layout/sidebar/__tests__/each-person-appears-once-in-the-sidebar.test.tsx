/**
 * Each person appears once in the sidebar, after a reload (owner-approved design, revision 2).
 *
 * The owner's screenshot: four members of a node, two of them with years of messages. After a reload
 * the two were drawn twice -- once as members, again under a divider as bare contacts -- above
 * "No conversations yet". The conversation loader had emptied every stored conversation's window
 * and the sidebar judged "has a conversation" by that window.
 *
 * Real: MembersSection and everything it draws, the conversation hook, ConversationManager and its
 * loader, the planner. Stood in, as I/O: the agent's conversation store, the members request and
 * the event it answers on, the contacts and groups hooks (agent), the pause store (agent), the
 * session lookups, presence, and the messenger singleton's construction (it binds the agent socket;
 * it hands out the real manager's conversations).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MembersPayload } from '@/lib/workspace-events';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { ConversationMetadata, P2PConversation } from '@/lib/p2p/p2p-types';
import type { RegisteredPeer } from '@/hooks/use-registered-peers';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import type { TabIdentity } from '@/lib/tab-identity';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarProvider } from '@/components/ui/sidebar';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

const ME: bigint = 1001n;
const ALEJANDRO: bigint = 1002n;
const JOHN: bigint = 1003n;
const MOBILE: bigint = 1004n;

function stored(peerCid: bigint, username: string, newest: number): ConversationMetadata {
  return { peerCid, ownerCid: ME, peerUsername: username, totalMessageCount: 12, oldestMessageTimestamp: 1, newestMessageTimestamp: newest, latestPage: 0, messagesPerPage: 50, unreadCount: 0, lastMessageIndex: 12, lastUpdated: newest };
}
const STORE: ConversationMetadata[] = [stored(ALEJANDRO, 'alejandro', 900), stored(MOBILE, 'tbraun-mobile', 500)];
const CONTACTS: RegisteredPeer[] = ([[JOHN, 'john', 'John Doe'], [ALEJANDRO, 'alejandro', 'Alejandro Torres'], [MOBILE, 'tbraun-mobile', 'Thomas Braun (Mobile)']] as const)
  .map(([cid, username, displayName]): RegisteredPeer => ({ cid: cid.toString(), username, displayName, isOnline: true, isConnected: true, connectionPath: null }));

let deliver: ((payload: MembersPayload) => void) | null = null;
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {} }),
}));
vi.mock('@/lib/workspace-service', () => ({ default: { listMembers: async (): Promise<void> => {} } }));
vi.mock('@/lib/workspace-events', () => ({
  workspaceEvents: {
    onMemberEvent: (event: string, cb: (payload: MembersPayload) => void): (() => void) => {
      if (event !== 'members:hidden') deliver = cb;
      return (): void => {};
    },
  },
}));
vi.mock('@/contexts/WorkspaceContext', () => ({
  useWorkspace: (): { state: Record<string, unknown> } => ({ state: { nodes: {}, currentUser: { username: 'tbraun' }, workspace: { name: 'Bench' } } }),
}));
vi.mock('@/hooks', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  useGroupConversations: (): { groups: never[]; createGroup: () => Promise<string> } => ({ groups: [], createGroup: async (): Promise<string> => '' }),
  useRegisteredPeers: (): { registeredPeers: RegisteredPeer[] } => ({ registeredPeers: CONTACTS }),
  useEventListener: (): void => {},
}));
vi.mock('@/hooks/use-tab-identity', () => ({ useTabIdentity: (): TabIdentity => ({ username: 'tbraun', cid: ME }) }));
vi.mock('@/lib/tab-context', () => ({ getSelectedUser: async (): Promise<null> => null }));
vi.mock('@/lib/peer-registration-store', () => ({
  peerRegistrationStore: { getPendingCount: async (): Promise<number> => 0, getPendingRequests: async (): Promise<never[]> => [] },
}));
vi.mock('@/lib/p2p-pause', () => ({
  peerPauseStore: { status: async (): Promise<string> => 'active', subscribe: (): (() => void) => (): void => {} },
}));
vi.mock('@/lib/p2p/message-pagination-store', () => ({
  messagePaginationStore: { loadAllMetadata: async (): Promise<ConversationsHeld> => ({ conversations: STORE, withInstalledAgent: [] }) },
}));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => ME }));
vi.mock('@/lib/connection', () => ({ connectionManager: { getConnectionInfo: (): { cid: bigint; serverAddress: string } => ({ cid: ME, serverAddress: 'bench' }) } }));
vi.mock('@/lib/p2p-auto-connect-service', () => ({
  p2pAutoConnectService: { peerOnlineStatus: (): boolean => true, isPeerConnectedForSession: (): boolean => true, getPeerConnectionInfo: (): null => null },
}));
const { ConversationManager } = await import('@/lib/p2p/conversation-manager');
const manager: InstanceType<typeof ConversationManager> = new ConversationManager({ getCurrentCid: async () => ME, maxMessagesPerConversation: 100, maxQueueSize: 100 });
vi.mock('@/lib/p2p', () => ({
  P2PMessengerManager: { getInstance: (): { getAllConversations: () => P2PConversation[] } => ({ getAllConversations: (): P2PConversation[] => manager.getAllConversations() }) },
}));

import { MembersSection } from '../MembersSection';
import type { ConversationsHeld } from '@/lib/agent-conversations/requests';

function member(username: string, displayName: string): WorkspaceMember {
  return { id: username, username, displayName, isOnline: null } as unknown as WorkspaceMember;
}

describe('the sidebar after a reload, with two members you have messages with', () => {
  it('lists every person once, the chats first, and no "No conversations yet"', async () => {
    await manager.loadFromStorage();
    render(
      <MemoryRouter initialEntries={['/workspace']}>
        <TooltipProvider><ConfirmDialogProvider><SidebarProvider><MembersSection /></SidebarProvider></ConfirmDialogProvider></TooltipProvider>
      </MemoryRouter>,
    );
    await waitFor((): void => { expect(deliver).not.toBeNull(); });
    act((): void => {
      deliver?.({ members: [member('tbraun', 'Thomas Braun'), member('john', 'John Doe'), member('alejandro', 'Alejandro Torres'), member('tbraun-mobile', 'Thomas Braun (Mobile)')], domainId: WORKSPACE_ROOT_ID } as MembersPayload);
    });

    await waitFor((): void => {
      const order: string[] = screen.getAllByTestId(/^member-row-(?!name|menu)/).map((el: HTMLElement) => el.getAttribute('data-testid') ?? '');
      expect(order).toEqual(['member-row-tbraun', 'member-row-alejandro', 'member-row-tbraun-mobile', 'member-row-john']);
    });
    for (const cid of [ME, ALEJANDRO, JOHN, MOBILE]) {
      expect(document.querySelectorAll(`[data-peer-cid="${cid}"]`), `CID ${cid} is not listed exactly once`).toHaveLength(1);
    }
    expect(screen.queryByTestId('no-conversations-yet')).toBeNull();
    expect(screen.getByTestId('member-row-alejandro')).toHaveAttribute('data-contact', 'true');
    expect(screen.getByTestId('member-row-alejandro').textContent).toContain('Connected');
  });
});
