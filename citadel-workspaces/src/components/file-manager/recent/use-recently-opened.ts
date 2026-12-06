/**
 * Recently opened across this account's chats, read from the recent store when the list is shown
 * (so what another window opened is there too). A failed read is said, never an empty list.
 */
import { useEffect, useState } from 'react';
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { OpenedAcross } from '@/lib/chat/recent/recent-index';

export interface RecentlyOpenedState {
  /** Null until read. */
  readonly items: readonly OpenedAcross[] | null;
  readonly failure: string | null;
}

const UNREAD: RecentlyOpenedState = { items: null, failure: null };

export function useRecentlyOpened(store: RecentStore, account: bigint | null): RecentlyOpenedState {
  const [state, setState] = useState<RecentlyOpenedState>(UNREAD);
  useEffect((): (() => void) | undefined => {
    setState(UNREAD);
    if (account === null) return undefined;
    let live: boolean = true;
    store.across(account).then(
      (items: readonly OpenedAcross[]): void => { if (live) setState({ items, failure: null }); },
      (error: unknown): void => {
        if (live) setState({ items: null, failure: `Recently opened could not be read: ${error instanceof Error ? error.message : String(error)}` });
      },
    );
    return (): void => { live = false; };
  }, [store, account]);
  return state;
}
