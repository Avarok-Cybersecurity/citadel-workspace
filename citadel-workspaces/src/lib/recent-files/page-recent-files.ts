/**
 * The page's recent files: the store over this browser's IndexedDB, and the one set of open grants
 * every app reports through. Kept apart from the store's and the grants' rules so those import no
 * browser storage.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { webLocks } from '@/lib/storage/web-locks';
import { errorLog } from '@/lib/debug-config';
import { OPEN_REPORT_WINDOW_MS, recentFilesStore, type OpenedFile, type RecentFilesStore } from './recent-files-store';
import { openGrants, type OpenGrants } from './app-open-reports';

export const pageRecentFiles: RecentFilesStore = recentFilesStore({
  backend: {
    read: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
    write: (key: string, value: unknown): Promise<void> => dbPut('keyValue', key, value),
  },
  locks: webLocks(),
  now: (): number => Date.now(),
  windowMs: OPEN_REPORT_WINDOW_MS,
});

/**
 * Records an open the page made itself, or one an app reported. Background work beside the open:
 * the file opens whether or not it was recorded, and a failure is logged.
 */
export function recordOpen(account: bigint, opened: OpenedFile): void {
  pageRecentFiles.noteOpened(account, opened).catch((error: unknown): void => {
    errorLog('RecentFiles', `opening ${opened.name} was not added to the recent files`, error);
  });
}

export const pageOpenGrants: OpenGrants = openGrants({ record: recordOpen, newId: (): string => crypto.randomUUID() });
