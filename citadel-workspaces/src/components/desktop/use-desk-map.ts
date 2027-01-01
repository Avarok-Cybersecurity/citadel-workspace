/**
 * The map's two ties to a workspace page: the workspace and the tree the page already holds (each
 * place's name, its level's name from the live schema, its parent and what is inside it) and the way to another
 * space's desktop, which opens that person's Desktop tab there and goes.
 */
import { useCallback, useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { deviceTabMemory } from '@/lib/chat/tab-memory/tab-memory-device';
import type { MapNode } from '@/lib/desktop/desk-map';
import { mapOf } from '@/lib/desktop/page-map';
import { DESKTOP_TAB } from '@/lib/node-tabs/tab-list';
import { errorLog } from '@/lib/debug-config';
import type { DeskMap } from './desk-ports';

export function useDeskMap(account: bigint | undefined): DeskMap {
  const { state } = useWorkspace();
  const select: SelectNode = useSelectNode();
  const { nodes } = state;
  const workspaceName: string | null = state.workspace?.name ?? null;
  const node: (id: string) => MapNode | null = useMemo((): ((id: string) => MapNode | null) => mapOf(nodes, workspaceName), [nodes, workspaceName]);
  const goTo: (nodeId: string) => void = useCallback((nodeId: string): void => {
    const go = (): void => { select(nodeId).catch((error: unknown): void => errorLog('Desktop', 'the space could not be opened from the map', error)); };
    if (account === undefined || account <= 0n) { go(); return; }
    const memory: ReturnType<typeof deviceTabMemory.forPane> = deviceTabMemory.forPane(account, nodeId);
    memory.change({ kind: 'open', tab: { id: DESKTOP_TAB.key, title: 'Desktop' } }).then((): Promise<unknown> => memory.change({ kind: 'activate', id: DESKTOP_TAB.key }))
      .catch((error: unknown): void => errorLog('Desktop', 'the Desktop tab was not opened in the space the map leads to', error)).finally(go);
  }, [account, select]);
  return useMemo((): DeskMap => ({ node, goTo }), [node, goTo]);
}
