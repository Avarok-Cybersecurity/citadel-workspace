/**
 * A recent file and the file manager's address name the same thing: whose storage, and a path in
 * it. These two turn one into the other, so a recorded open reopens exactly where it was opened.
 */
import type { FileManagerTarget, StorageRef } from '@/lib/file-manager-location';
import type { FileRef, RecentTarget } from './recent-file';

/** The file manager's storage as a recent file's target; null for one the address could not read. */
export function recentTargetOf(storage: StorageRef): RecentTarget | null {
  if (storage.kind === 'server') return { kind: 'server' };
  return storage.kind === 'peer' ? { kind: 'peer', cid: storage.cid } : null;
}

/** Where the file manager opens `file`: its storage, at its path, which opens it in its app. */
export function fileManagerTargetOf(file: FileRef): FileManagerTarget {
  return { storage: file.target, path: file.path, item: null, via: null };
}
