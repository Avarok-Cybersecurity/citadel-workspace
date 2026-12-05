/**
 * Names for the chats a document was opened in, from what the app already holds: the registered
 * peers the file manager lists, and the workspace tree's nodes and own account.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { StoragePeer } from '../storage-peers';
import type { ChatNames } from '../chat-destination';

export function useChatNames(peers: readonly StoragePeer[]): ChatNames {
  const { state } = useWorkspace();
  const { nodes, currentUser } = state;
  return useMemo((): ChatNames => ({
    peer: (cid: bigint): { username: string; displayName: string } | null => {
      const found: StoragePeer | undefined = peers.find((p: StoragePeer): boolean => p.cid === cid);
      return found === undefined ? null : { username: found.username, displayName: found.displayName || found.username };
    },
    node: (nodeId: string): string | null => nodes[nodeId]?.name ?? null,
    ownUsername: currentUser?.username ?? null,
  }), [peers, nodes, currentUser]);
}
