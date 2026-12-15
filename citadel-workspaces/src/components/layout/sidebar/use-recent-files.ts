/**
 * The account's recent files, for the rows under Files: read from the store on mount, again whenever
 * this window records or removes one, and when the window comes back into view (another window may
 * have opened something meanwhile). Nothing while unread: no placeholder.
 *
 * The account is asked for at each read, by the resolver the file manager records opens under
 * (getCurrentCid), so the list read is the list written, also after this tab signs in or switches.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { RecentFilesStore } from '@/lib/recent-files/recent-files-store';
import type { RecentFile } from '@/lib/recent-files/recent-file';
import { errorLog } from '@/lib/debug-config';

export interface RecentFilesRead {
  /** The account the list was read for; null when no one is signed in on this tab. */
  readonly account: bigint | null;
  readonly files: readonly RecentFile[];
}

const NONE: RecentFilesRead = { account: null, files: [] };

export function useRecentFiles(store: RecentFilesStore, currentAccount: () => Promise<bigint | null>): RecentFilesRead {
  const [read, setRead] = useState<RecentFilesRead>(NONE);
  // A slow read overtaken by a newer one writes nothing.
  const latest: MutableRefObject<number> = useRef<number>(0);

  const load: () => void = useCallback((): void => {
    const ticket: number = ++latest.current;
    const reading = async (): Promise<RecentFilesRead> => {
      const account: bigint | null = await currentAccount();
      return account === null ? NONE : { account, files: await store.list(account) };
    };
    reading().then(
      (next: RecentFilesRead): void => { if (ticket === latest.current) setRead(next); },
      (error: unknown): void => { errorLog('RecentFiles', 'the recent files could not be read', error); },
    );
  }, [store, currentAccount]);

  useEffect((): (() => void) => {
    load();
    const stop: () => void = store.subscribe(load);
    const onVisible = (): void => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return (): void => {
      stop();
      document.removeEventListener('visibilitychange', onVisible);
      latest.current += 1;
    };
  }, [store, load]);

  return read;
}
