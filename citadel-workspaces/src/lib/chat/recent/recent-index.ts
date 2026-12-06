/**
 * Recently opened across every chat, for the file manager: the per-chat lists are the one store
 * (recent-store.ts). What is kept beside them is only which chats have one, and when each was
 * last opened in, so the lists to read are known without a scan of the agent's keys. The
 * documents, their names and their times are read from the chats' own lists, never copied here.
 * Pure (SBIO).
 */
import { conversationKeyOf, type ChatPlace } from './chat-place';
import { RECENT_LIMIT, type OpenedRecord } from './recent-items';

/** A chat with a recent list, and when something was last opened in it (wall-clock ms). */
export interface ChatOpened {
  readonly place: ChatPlace;
  readonly openedAt: number;
}

/** A recently opened document or file, with the chat it was opened in. */
export interface OpenedAcross extends OpenedRecord {
  readonly place: ChatPlace;
}

/** Chats the index names: enough that the cross-chat list is full whatever the spread. */
export const RECENT_CHATS_LIMIT: number = RECENT_LIMIT;

const sameChat = (a: ChatPlace, b: ChatPlace): boolean => conversationKeyOf(a) === conversationKeyOf(b);

/** `chats` with `place` moved to the front at `at`, the least recent dropped past the limit. */
export function noteChatOpened(chats: readonly ChatOpened[], place: ChatPlace, at: number): ChatOpened[] {
  return [{ place, openedAt: at }, ...chats.filter((c: ChatOpened): boolean => !sameChat(c.place, place))]
    .sort((a: ChatOpened, b: ChatOpened): number => b.openedAt - a.openedAt)
    .slice(0, RECENT_CHATS_LIMIT);
}

/** Every chat's records, newest first across all of them, at most RECENT_LIMIT. */
export function openedAcross(lists: readonly { readonly place: ChatPlace; readonly records: readonly OpenedRecord[] }[]): OpenedAcross[] {
  return lists
    .flatMap(({ place, records }): OpenedAcross[] => records.map((r: OpenedRecord): OpenedAcross => ({ ...r, place })))
    .sort((a: OpenedAcross, b: OpenedAcross): number => b.openedAt - a.openedAt)
    .slice(0, RECENT_LIMIT);
}
