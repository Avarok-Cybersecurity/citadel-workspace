/** Reading a storage's file list without opening it, and hearing when one changes: the engine every file list reads by. */
import type { OpenStorage } from '@/lib/explorer/place';
import { revfsService } from '@/lib/revfs';
import { peerTreeKey, serverTreeKey } from '@/lib/revfs/tree-operations';
import type { RevfsNode, TreeKey } from '@/types/revfs-types';

export interface StorageReader {
  readonly read: (account: bigint, storage: OpenStorage) => Promise<RevfsNode>;
  readonly subscribe: (heard: (key: TreeKey, tree: RevfsNode) => void) => () => void;
}

export const storageKeyOf = (account: bigint, storage: OpenStorage): TreeKey => (storage.kind === 'server' ? serverTreeKey(account) : peerTreeKey(account, storage.cid));

export const pageStorageReader: StorageReader = {
  read: (account: bigint, storage: OpenStorage): Promise<RevfsNode> => (storage.kind === 'server' ? revfsService.getServerTree(account) : revfsService.getTree(account, storage.cid)),
  subscribe: (heard: (key: TreeKey, tree: RevfsNode) => void): (() => void) => revfsService.onTreeChanged(heard),
};
