/**
 * How many conversations are on the page (ChatPane counts itself in and out). On a phone the
 * notifications question is not put above an open one (layout/notice-shelf/NoticeShelf.tsx).
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export const openChats: ValueStore<number> = createValueStore('open-chats', 0);

export function countOpenChat(): () => void {
  openChats.set(openChats.get() + 1);
  return (): void => openChats.set(openChats.get() - 1);
}
