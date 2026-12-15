/**
 * Where the recent files are kept: this device's browser storage, one list per account
 * (`recent-files:<cid>`), never sent anywhere. The file manager owns it; apps reach it only through
 * the open reports (app-open-reports.ts), the host's own opens through `noteOpened`.
 *
 * One open is one entry: the same file reported again within `windowMs` (a double mount, a
 * re-render) is dropped before anything is read, so two reports racing each other count once too.
 * A read-modify-write takes its turn across this browser's windows.
 */
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import {
  RECENT_FILES_VERSION, fileKey, noteOpen, readRecentFiles, withoutFile, type FileRef, type RecentFile,
} from './recent-file';

/** The same file reported again within this long is the same open. */
export const OPEN_REPORT_WINDOW_MS: number = 2_000;

export interface RecentFilesBackend {
  read(key: string): Promise<unknown>;
  write(key: string, value: unknown): Promise<void>;
}

export type OpenedFile = Omit<RecentFile, 'openedAt'>;

export interface RecentFilesStore {
  /** The account's recent files, the one opened last first. */
  list(account: bigint): Promise<readonly RecentFile[]>;
  /** Records an open; false when it repeats one inside the window and was not recorded. */
  noteOpened(account: bigint, opened: OpenedFile): Promise<boolean>;
  remove(account: bigint, ref: FileRef): Promise<void>;
  /** Told the account whose list changed in this window; returns the stop. */
  subscribe(listener: (account: bigint) => void): () => void;
}

export interface RecentFilesDeps {
  readonly backend: RecentFilesBackend;
  readonly locks: ExclusiveLocks;
  /** Wall-clock milliseconds. */
  readonly now: () => number;
  readonly windowMs: number;
}

const keyOf = (account: bigint): string => {
  if (account <= 0n) throw new Error(`recent files are kept under a signed-in account, not cid ${account.toString()}`);
  return `recent-files:${account.toString()}`;
};

export function recentFilesStore({ backend, locks, now, windowMs }: RecentFilesDeps): RecentFilesStore {
  const listeners: Set<(account: bigint) => void> = new Set<(account: bigint) => void>();
  const lastReported: Map<string, number> = new Map<string, number>();
  const tell = (account: bigint): void => { for (const listener of [...listeners]) listener(account); };
  const list = async (account: bigint): Promise<RecentFile[]> => readRecentFiles(await backend.read(keyOf(account)));
  const change = async (account: bigint, edit: (files: RecentFile[]) => RecentFile[]): Promise<void> => {
    const key: string = keyOf(account);
    await locks.run(key, async (): Promise<void> => {
      await backend.write(key, { version: RECENT_FILES_VERSION, files: edit(await list(account)) });
    });
    tell(account);
  };

  return {
    list,
    noteOpened: async (account: bigint, opened: OpenedFile): Promise<boolean> => {
      const at: number = now();
      const report: string = `${keyOf(account)}|${fileKey(opened)}`;
      const previous: number | undefined = lastReported.get(report);
      if (previous !== undefined && at - previous < windowMs) return false;
      lastReported.set(report, at);
      await change(account, (files: RecentFile[]): RecentFile[] => noteOpen(files, { ...opened, openedAt: at }));
      return true;
    },
    remove: (account: bigint, ref: FileRef): Promise<void> => change(account, (files: RecentFile[]): RecentFile[] => withoutFile(files, ref)),
    subscribe: (listener: (account: bigint) => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
  };
}
