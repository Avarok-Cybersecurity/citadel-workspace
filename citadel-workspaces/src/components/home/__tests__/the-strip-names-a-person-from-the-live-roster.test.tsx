/**
 * The catch-up strip names a person from the workspace's roster as it is now, not as it was when
 * the conversation was first listed: a chat known before the member list arrived reads "Peer
 * JCPP70" only until the list does, and then by the person's name. (An open chat's header once
 * kept such a stand-in for good; the strip must not.)
 *
 * Real: useUnread and the roster's naming rule. Doubles: the workspace state, and the three lists
 * the agent gives (registered peers, conversations, groups).
 */
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { WorkspaceState } from '@/contexts/WorkspaceContext';
import type { WorkspaceMember } from '@/types/workspace-entities';

const workspace: { state: Partial<WorkspaceState> } = { state: { members: {} } };
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: (): unknown => ({ state: workspace.state }) }));
vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): unknown => ({ registeredPeers: [] }) }));
vi.mock('@/hooks/use-group-conversations', () => ({ useGroupConversations: (): unknown => ({ groups: [] }) }));
const CONVERSATIONS: unknown[] = [{ peerCid: '77', peerUsername: 'fred', peerDisplayName: 'Peer JCPP70', unreadCount: 2, lastMessageTime: 5 }];
vi.mock('@/hooks/use-conversation-peers', () => ({ useConversationPeers: (): unknown => ({ peersWithConversations: CONVERSATIONS }) }));
vi.mock('@/hooks/use-guarded-navigate', () => ({ useGuardedNavigate: (): unknown => vi.fn() }));
vi.mock('@/hooks/use-select-node', () => ({ useSelectNode: (): unknown => vi.fn() }));
vi.mock('@/components/layout/sidebar/use-open-conversation', () => ({ useOpenConversation: (): unknown => vi.fn() }));

const { useUnread } = await import('../use-catch-up');

describe("the catch-up strip's name for a person", () => {
  it('is the stand-in only until the member list arrives, then the name on the roster', () => {
    workspace.state = { members: {} };
    const { result, rerender } = renderHook(() => useUnread());
    expect(result.current.chats.map((c) => c.name)).toEqual(['Peer JCPP70']);
    workspace.state = { members: { fred: { id: 'fred', username: 'fred', displayName: 'Fred Braun' } as WorkspaceMember } };
    rerender();
    expect(result.current.chats.map((c) => c.name)).toEqual(['Fred Braun']);
    // What opening it passes on is the username, never the stand-in.
    expect(result.current.chats[0].peerUsername).toBe('fred');
  });
});
