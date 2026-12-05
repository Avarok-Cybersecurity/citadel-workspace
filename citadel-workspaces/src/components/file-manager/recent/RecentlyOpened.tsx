/**
 * Recently opened, in the file manager: the documents and files this account opened in any of
 * its chats, the latest first, each with its chat. From the chats' own recent lists
 * (lib/chat/recent/recent-store.ts), so a chat's Recent menu and this list never disagree, and
 * both outlast a sign-out (the agent keeps them).
 */
import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { StoragePeer } from '../storage-peers';
import type { ChatDestination, ChatNames } from '../chat-destination';
import { OpenedList } from './OpenedList';
import { openedRows, type OpenedRow } from './opened-rows';
import { useChatNames } from './use-chat-names';
import { useOpenInChat } from './use-open-in-chat';
import { useRecentlyOpened, type RecentlyOpenedState } from './use-recently-opened';

interface RecentlyOpenedProps {
  readonly store: RecentStore;
  readonly account: bigint | null;
  readonly peers: readonly StoragePeer[];
}

export function RecentlyOpened({ store, account, peers }: RecentlyOpenedProps): JSX.Element {
  const { items, failure }: RecentlyOpenedState = useRecentlyOpened(store, account);
  const names: ChatNames = useChatNames(peers);
  const open: (destination: ChatDestination) => void = useOpenInChat();
  const { pathname, search } = useLocation();
  const rows: readonly OpenedRow[] | null = useMemo(
    (): readonly OpenedRow[] | null => (items === null ? null : openedRows(items, names, { pathname, search })),
    [items, names, pathname, search],
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <OpenedList
        heading="Recently opened" intro="Documents and files you opened in your chats, the latest first. Each opens in its chat."
        rows={rows} failure={failure} empty="Documents and files you open in a chat will be listed here."
        verb="Opened" onOpen={open} testId="fm-recent"
      />
    </div>
  );
}
