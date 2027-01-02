/**
 * The map's two ties to a workspace page: the tree the page already holds (each space's name, its
 * level's name from the live schema, its parent and what is inside it) and the way to another
 * space's desktop, which opens that person's Desktop tab there and goes.
 */
import { useCallback, useMemo } from 'react';
import { levelLabel } from '@/components/layout/sidebar/FocusedTree/level-labels';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { deviceTabMemory } from '@/lib/chat/tab-memory/tab-memory-device';
import type { MapNode } from '@/lib/desktop/desk-map';
import { DESKTOP_TAB } from '@/lib/node-tabs/tab-list';
import { errorLog } from '@/lib/debug-config';
import type { DeskMap } from './desk-ports';

export function useDeskMap(account: bigint | undefined): DeskMap {
  const { state } = useWorkspace();
  const select: SelectNode = useSelectNode();
  const { nodes } = state;
  const node: (id: string) => MapNode | null = useCallback((id: string): MapNode | null => {
    const found: DomainNode | undefined = nodes[id];
    return found === undefined ? null : { id: found.id, name: found.name, kind: levelLabel(found), parent: found.parent_id, children: found.children };
  }, [nodes]);
  const goTo: (nodeId: string) => void = useCallback((nodeId: string): void => {
    const go = (): void => { select(nodeId).catch((error: unknown): void => errorLog('Desktop', 'the space could not be opened from the map', error)); };
    if (account === undefined || account <= 0n) { go(); return; }
    const memory: ReturnType<typeof deviceTabMemory.forPane> = deviceTabMemory.forPane(account, nodeId);
    memory.change({ kind: 'open', tab: { id: DESKTOP_TAB.key, title: 'Desktop' } }).then((): Promise<unknown> => memory.change({ kind: 'activate', id: DESKTOP_TAB.key }))
      .catch((error: unknown): void => errorLog('Desktop', 'the Desktop tab was not opened in the space the map leads to', error)).finally(go);
  }, [account, select]);
  return useMemo((): DeskMap => ({ node, goTo }), [node, goTo]);
}
