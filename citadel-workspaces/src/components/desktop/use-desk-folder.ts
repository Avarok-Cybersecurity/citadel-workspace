/**
 * A desktop's folder on a workspace page: a folder of the person's own server storage, through the
 * file manager's tree and its operations, so what is on the desktop is what Files shows there and
 * neither holds a list of its own.
 */
import { useMemo, useRef, type MutableRefObject } from 'react';
import { useServerRevfsTree } from '@/hooks/useServerRevfsTree';
import type { PulledChunk } from '@/types/revfs-intents';
import type { RevfsNode } from '@/types/revfs-types';
import type { UseServerRevfsTreeResult } from '@/hooks/useRevfsTree-types';
import { foldersTo, type FolderItem, type StorageHere } from '@/lib/desktop/desk-files';
import { findNode } from '@/lib/revfs/tree-operations';
import { SERVER_STORAGE_CHECKING } from '@/lib/revfs/storage-offer';
import { readPulledFile } from '@/components/file-manager/pulled-file-reader';
import type { DeskFolder } from './desk-ports';

const NO_ITEMS: readonly FolderItem[] = [];
export const PLACE_UNKNOWN: string = 'This desktop has no folder: where it is in the workspace is not known.';
export const READING: string = 'Reading your files…';
const NOT_READY: string = 'Your files are not ready yet. Try again in a moment.';

const itemOf = (node: RevfsNode): FolderItem => ({ name: node.name, kind: node.type === 'directory' ? 'folder' : 'file', path: node.path });

/** What the desktop may do with its files now; when nothing, why, and only what is so: a wait is named for what it waits for. */
export function storageOf({ storageOffer, error, tree }: Pick<UseServerRevfsTreeResult, 'storageOffer' | 'error' | 'tree'>, path: string | null): StorageHere {
  if (storageOffer.kind === 'refused') return { kind: 'off', why: storageOffer.reason };
  if (error !== null) return { kind: 'off', why: 'Your files could not be read.' };
  if (storageOffer.kind === 'checking') return { kind: 'off', why: SERVER_STORAGE_CHECKING };
  if (path === null) return { kind: 'off', why: PLACE_UNKNOWN };
  return tree === null ? { kind: 'off', why: READING } : { kind: 'ready' };
}

type Changes = Omit<DeskFolder, 'at' | 'storage' | 'exists' | 'items'>;

export function useDeskFolder(account: bigint | null, path: string | null): DeskFolder {
  const files: UseServerRevfsTreeResult = useServerRevfsTree(account);
  const latest: MutableRefObject<UseServerRevfsTreeResult> = useRef<UseServerRevfsTreeResult>(files);
  latest.current = files;
  const { tree } = files;
  const folder: RevfsNode | null = useMemo((): RevfsNode | null => { const node: RevfsNode | null = tree === null || path === null ? null : findNode(tree, path); return node?.type === 'directory' ? node : null; }, [tree, path]);
  const items: readonly FolderItem[] = useMemo((): readonly FolderItem[] => folder?.children?.map(itemOf) ?? NO_ITEMS, [folder]);

  const changes: Changes = useMemo((): Changes => {
    /** `false` is a change that reached no server: there is no session. */
    const made = async (change: Promise<boolean>): Promise<void> => { if (!(await change)) throw new Error(NOT_READY); };
    const node = (item: FolderItem): RevfsNode => {
      const found: RevfsNode | null = latest.current.tree === null ? null : findNode(latest.current.tree, item.path);
      if (found === null) throw new Error(`“${item.name}” is no longer there.`);
      return found;
    };
    return {
      make: async ({ kind, name }: { kind: 'file' | 'folder'; name: string }): Promise<void> => {
        const before: RevfsNode | null = latest.current.tree;
        if (before === null || path === null || account === null) throw new Error(NOT_READY);
        for (const each of foldersTo(path)) if (findNode(before, each) === null) await made(latest.current.mkdir(each));
        if (kind === 'folder') { await made(latest.current.mkdir(`${path}/${name}`)); return; }
        const empty: Uint8Array = new Uint8Array(0);
        await made(latest.current.uploadFile(path, name, { fileId: crypto.randomUUID(), fileName: name, fileSize: empty.byteLength, fileType: '', virtualDirectory: path, uploadedByCid: account }, empty));
      },
      rename: (item: FolderItem, to: string): Promise<void> => made(latest.current.rename(item.path, to)),
      duplicate: (item: FolderItem): Promise<void> => made(latest.current.copy(item.path, item.path.slice(0, item.path.lastIndexOf('/')))),
      remove: (item: FolderItem): Promise<void> => made(item.kind === 'folder' ? latest.current.rmdir(item.path) : latest.current.removeFile(item.path)),
      read: async (item: FolderItem): Promise<Uint8Array> => readPulledFile(node(item), {
        pull: async (of: RevfsNode): Promise<void> => { await latest.current.downloadFile(of.path); },
        readChunk: (of: RevfsNode, offset: bigint, maxLen: number): Promise<PulledChunk> => latest.current.readPulledChunk(of.path, offset, maxLen),
      }),
    };
  }, [account, path]);

  const { storageOffer, error } = files;
  const storage: StorageHere = useMemo((): StorageHere => storageOf({ storageOffer, error, tree }, path), [storageOffer, error, tree, path]);
  return useMemo((): DeskFolder => ({ at: account === null || path === null ? null : { account, path }, storage, exists: folder !== null, items, ...changes }), [account, path, storage, folder, items, changes]);
}
