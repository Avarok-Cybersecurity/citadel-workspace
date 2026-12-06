/**
 * A chat's Recent menu state: this account's opened records, read from the store when the menu
 * opens (so another window's opens are there too), and each open recorded as it happens.
 *
 * Recording is background work beside the open itself: the document opens whether or not the
 * agent kept the record, and a failure is logged and shown the next time the menu is read.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { RecentPort } from '@/lib/chat/recent/recent-store';
import type { OpenedRecord, Opening } from '@/lib/chat/recent/recent-items';
import { errorLog } from '@/lib/debug-config';

export interface RecentChat {
  /** False where the conversation keeps no recent list (no account, or nothing to reopen). */
  readonly available: boolean;
  /** Null until read. */
  readonly opened: readonly OpenedRecord[] | null;
  /** Why the list could not be read or kept, in a sentence; null when it was. */
  readonly failure: string | null;
  readonly refresh: () => void;
  readonly note: (opening: Opening) => void;
}

const sentence = (what: string, error: unknown): string => `${what}: ${error instanceof Error ? error.message : String(error)}`;

export function useRecentChat(port: RecentPort | null): RecentChat {
  const [opened, setOpened] = useState<readonly OpenedRecord[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const live: MutableRefObject<boolean> = useRef<boolean>(true);
  useEffect((): (() => void) => {
    live.current = true;
    return (): void => { live.current = false; };
  }, []);

  const refresh: () => void = useCallback((): void => {
    if (port === null) return;
    port.list().then(
      (records: readonly OpenedRecord[]): void => { if (live.current) { setOpened(records); setFailure(null); } },
      (error: unknown): void => { if (live.current) setFailure(sentence('Recent documents could not be read', error)); },
    );
  }, [port]);

  const note: (opening: Opening) => void = useCallback((opening: Opening): void => {
    if (port === null) return;
    port.noteOpened(opening).then(refresh, (error: unknown): void => {
      errorLog('RecentChat', 'an open was not recorded', error);
      if (live.current) setFailure(sentence('This open was not added to Recent', error));
    });
  }, [port, refresh]);

  // A conversation switched in place starts from its own list.
  useEffect((): void => { setOpened(null); setFailure(null); refresh(); }, [refresh]);

  return { available: port !== null, opened, failure, refresh, note };
}
