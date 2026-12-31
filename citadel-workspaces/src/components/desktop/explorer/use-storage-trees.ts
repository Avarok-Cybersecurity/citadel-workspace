/**
 * The storages this window has read: the one that is open, the person's own (whose folders are the
 * favourites), and any other a typed path led into. Kept current as they change.
 */
import { useCallback, useEffect, useState } from 'react';
import { sameStorage, type OpenStorage } from '@/lib/explorer/place';
import type { RevfsNode, TreeKey } from '@/types/revfs-types';
import { storageKeyOf, type StorageReader } from './storage-reader';

export interface StorageTrees {
  readonly tree: (storage: OpenStorage) => RevfsNode | null;
  /** Reads one that has not been read; rejects when it cannot be. */
  readonly read: (storage: OpenStorage) => Promise<void>;
}

type Trees = ReadonlyMap<TreeKey, RevfsNode>;

export function useStorageTrees(reader: StorageReader, account: bigint | null, open: { readonly storage: OpenStorage; readonly tree: RevfsNode } | null): StorageTrees {
  const [trees, setTrees] = useState<Trees>(new Map());
  useEffect((): (() => void) => {
    setTrees(new Map());
    return reader.subscribe((key: TreeKey, tree: RevfsNode): void => setTrees((was: Trees): Trees => (was.has(key) ? new Map(was).set(key, tree) : was)));
  }, [reader, account]);
  const tree: StorageTrees['tree'] = useCallback((storage: OpenStorage): RevfsNode | null => {
    if (open !== null && sameStorage(open.storage, storage)) return open.tree;
    return account === null ? null : trees.get(storageKeyOf(account, storage)) ?? null;
  }, [trees, account, open]);
  const read: StorageTrees['read'] = useCallback(async (storage: OpenStorage): Promise<void> => {
    if (account === null) throw new Error('nobody is signed in');
    const found: RevfsNode = await reader.read(account, storage);
    setTrees((was: Trees): Trees => new Map(was).set(storageKeyOf(account, storage), found));
  }, [reader, account]);
  return { tree, read };
}
