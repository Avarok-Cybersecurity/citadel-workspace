/**
 * The workspace's open chat takes its person from the live lists, not from the address: one opened
 * as `p2pUser=Peer JCPP70` kept that name in its header beside a sidebar row reading "Fred Braun"
 * (reported 2026-12-11).
 *
 * Mocked: `usePermission` (agent I/O) and P2PChat, which dials the peer; the stand-in prints the
 * name and the username WorkspaceView hands it, which is what is under test.
 */
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import { ESTATE, renderHierarchy } from '@/components/layout/sidebar/__tests__/render-hierarchy';
import { eventEmitter } from '@/lib/event-emitter';
import { recordMemberNames } from '@/lib/member-names';
import { p2pRegistrationService, type Peer } from '@/lib/p2p-registration-service';
import { WorkspaceView } from '../WorkspaceView';

vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({
    allowed: true, loading: false, reason: null, unanswered: false, answered: true, refresh: async (): Promise<void> => {},
  }) as UsePermissionResult,
}));
vi.mock('@/components/p2p/P2PChat', () => ({
  P2PChat: ({ peerName, peerUsername }: { peerName?: string; peerUsername?: string }): JSX.Element => (
    <h1 data-username={peerUsername ?? 'unknown'}>{peerName}</h1>
  ),
}));

const FRED: bigint = 8123456789012345678n;

describe('a chat opened before the member list had loaded', () => {
  it('shows the person\'s name once the lists arrive, and addresses them by username', () => {
    renderHierarchy(ESTATE, `/workspace?showP2P=true&channel=${FRED.toString()}&p2pUser=Peer+JCPP70`, <WorkspaceView nodeId={null} />);
    expect(screen.getByRole('heading', { name: /^Peer / })).toHaveAttribute('data-username', 'unknown');

    act(() => {
      vi.spyOn(p2pRegistrationService, 'getPeers').mockReturnValue({ registeredPeers: [], allPeers: [{ cid: FRED, username: 'fred1' } as Peer] });
      eventEmitter.emit('p2p:peers-updated', undefined);
      recordMemberNames([{ id: 'fred1', displayName: 'Fred Braun' }]);
    });
    expect(screen.getByRole('heading', { name: 'Fred Braun' })).toHaveAttribute('data-username', 'fred1');
  });
});
