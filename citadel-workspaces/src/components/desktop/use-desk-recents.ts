/**
 * "Recent", as tiles: the apps opened in this space and the files and documents the account
 * opened (lib/recent-files), one list, newest first (lib/desktop/recents.ts). An app opens its
 * window; a file opens itself, in the file browser's window.
 */
import { useEffect, useMemo, useState } from 'react';
import type { RecentApp } from '@/lib/desktop/desk-memory';
import { mergeRecents, type DeskRecent } from '@/lib/desktop/recents';
import { fileKey, type RecentFile } from '@/lib/recent-files/recent-file';
import type { RecentFilesStore } from '@/lib/recent-files/recent-files-store';
import type { WindowApp } from '@/lib/desktop/window-types';
import { errorLog } from '@/lib/debug-config';
import { entryKey, type DeskEntry, type RecentTile } from './desk-entries';

const NO_FILES: readonly RecentFile[] = [];

/** The account's recent files, kept current as it opens more in this window. */
export function useRecentFiles(store: RecentFilesStore, account: bigint | null): readonly RecentFile[] {
  const [files, setFiles] = useState<readonly RecentFile[]>(NO_FILES);
  useEffect((): (() => void) | undefined => {
    if (account === null) { setFiles(NO_FILES); return undefined; }
    let live: boolean = true;
    const read = (): void => {
      store.list(account).then((list: readonly RecentFile[]): void => { if (live) setFiles(list); })
        .catch((error: unknown): void => errorLog('Desktop', 'the recent files could not be read', error));
    };
    read();
    const stop: () => void = store.subscribe((changed: bigint): void => { if (changed === account) read(); });
    return (): void => { live = false; stop(); };
  }, [store, account]);
  return files;
}

interface RecentTilesInput {
  apps: readonly RecentApp[];
  files: readonly RecentFile[];
  entryFor: (app: WindowApp) => DeskEntry;
  openApp: (entry: DeskEntry) => void;
  openFile: (file: RecentFile) => void;
}

export function useRecentTiles({ apps, files, entryFor, openApp, openFile }: RecentTilesInput): readonly RecentTile[] {
  return useMemo((): readonly RecentTile[] => mergeRecents(apps, files).map((recent: DeskRecent): RecentTile => {
    if (recent.kind === 'app') {
      const entry: DeskEntry = entryFor(recent.recent.app);
      return { key: entryKey(entry), name: entry.name, about: null, icon: { kind: 'entry', entry }, open: (): void => openApp(entry) };
    }
    const file: RecentFile = recent.file;
    const about: string = file.target.kind === 'server' ? 'your files' : `shared with ${file.peerName ?? 'a contact'}`;
    return { key: `file:${fileKey(file)}`, name: file.name, about, icon: { kind: 'file', fileName: file.name }, open: (): void => openFile(file) };
  }), [apps, files, entryFor, openApp, openFile]);
}
