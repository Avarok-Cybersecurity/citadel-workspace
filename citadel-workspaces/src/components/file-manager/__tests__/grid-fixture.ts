/**
 * The content grid's props for a test: real defaults for what a test does not
 * look at, with every action a spy so a test can say which one a gesture reached.
 * The spies stand in for the file manager's handlers, which talk to RE-VFS; what
 * is under test is the grid deciding which action a click, key or menu means.
 * `openersOf` is the product's lookup over the product's apps, spied, not stood in for.
 */
import { vi, type Mock } from 'vitest';
import type { RevfsNode } from '@/types/revfs-types';
import type { VFSItemActions } from '../vfs-item-actions';
import type { VFSContentGridProps } from '../VFSContentGrid';
import { openersOfNode } from '../file-openers';
import { BUILT_IN_OPENERS } from '@/lib/citadel-apps/openers/built-in-openers';

export type SpiedActions = { [K in keyof VFSItemActions]: VFSItemActions[K] & Mock };

export function spyActions(): SpiedActions {
  return {
    openFolder: vi.fn(), openFile: vi.fn(), asWidget: (): null => null, openersOf: vi.fn((node: RevfsNode) => openersOfNode(node, BUILT_IN_OPENERS, null)), openIn: vi.fn(), inspect: vi.fn(), download: vi.fn(), share: vi.fn(), moveTo: vi.fn(),
    copyLink: vi.fn(), remove: vi.fn(), rename: vi.fn(async (): Promise<void> => {}), cut: vi.fn(), copy: vi.fn(),
    paste: vi.fn(async (): Promise<void> => {}), newFolder: vi.fn(), upload: vi.fn(), refresh: vi.fn(), drop: vi.fn(),
  } as SpiedActions;
}

export function gridProps(tree: RevfsNode, over: Partial<VFSContentGridProps>): VFSContentGridProps {
  return {
    tree, currentPath: '/', view: 'list', actions: spyActions(), isP2P: false, storageName: 'Server storage',
    pendingPaths: new Set<string>(), peerLabel: 'Bob', cutItemPaths: new Set<string>(), hasPasteItems: false,
    selectedPaths: new Set<string>(), onSelect: vi.fn(), onSelectAll: vi.fn(), onClearSelection: vi.fn(),
    sortField: 'name', sortDirection: 'asc', filterText: '', onClearFilter: vi.fn(), upload: { kind: 'offered' },
    nameOf: (cid: bigint): string => `peer ${cid.toString()}`, now: 0,
    ...over,
  };
}
