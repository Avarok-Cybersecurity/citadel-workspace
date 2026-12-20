/**
 * A conversation's history port, with the reader's read mark kept beside it.
 *
 * Every "read" the pane tells a transport passes through `markRead` here, so this is the one
 * place the mark moves: to the newest message the read covers. And the newest page and the mark
 * are read together, so where the chat opens is decided before the pane first marks anything
 * read -- otherwise opening the chat would read it, and the unread would be gone before shown.
 */
import type { ChatMessage, HistoryEvent, HistoryPage, HistoryPort } from '@/lib/chat/transport/chat-transport';
import { advancedMark, openingFor, type Opening, type OpeningMessage, type ReadMark } from '@/lib/chat-scroll/opening';
import type { ReadMarkStore } from './read-mark-store';

export interface ReadMarkParams {
  readonly store: ReadMarkStore;
  /** readMarkKey(session, conversation); null where there is no session to keep it for. */
  readonly key: string | null;
  /** Called once, with where the chat opens, before the newest page is handed back. */
  readonly onOpening: (opening: Opening) => void;
  /** A mark that could not be read or kept; the chat still opens, at the newest. */
  readonly report: (error: unknown) => void;
}

export function openingMessage(m: ChatMessage): OpeningMessage {
  return { id: m.id, timestamp: m.timestamp, own: m.author.own, system: m.message_type === 'system_notice', status: m.status };
}

export function withReadMark(history: HistoryPort, { store, key, onOpening, report }: ReadMarkParams): HistoryPort {
  const known: Map<string, number> = new Map<string, number>();
  let mark: ReadMark | null = null;
  let decided: boolean = false;
  const learn = (messages: readonly ChatMessage[]): void => {
    for (const m of messages) known.set(m.id, m.timestamp);
  };
  const learnEvent = (event: HistoryEvent): void => {
    if (event.kind === 'arrived' || event.kind === 'recorded' || event.kind === 'replaced') learn([event.message]);
  };

  const newestOf = (ids: readonly string[] | null): ReadMark | null => {
    let newest: ReadMark | null = null;
    for (const [messageId, at] of known) {
      if (ids !== null && !ids.includes(messageId)) continue;
      if (newest === null || at >= newest.at) newest = { messageId, at };
    }
    return newest;
  };

  const advance = (ids: readonly string[] | null): void => {
    // Before the opening is decided, a read is the pane's reflex on mounting, not the reader's.
    if (!decided || key === null) return;
    const candidate: ReadMark | null = newestOf(ids);
    if (candidate === null) return;
    const next: ReadMark | null = advancedMark(mark, candidate);
    if (next === null) return;
    mark = next;
    store.put(key, next).catch(report);
  };

  const readMark = async (): Promise<ReadMark | null> => {
    if (key === null) return null;
    try { return await store.get(key); } catch (error: unknown) { report(error); return null; }
  };

  return {
    cached: (): readonly ChatMessage[] => history.cached(),
    focus: (): (() => void) => history.focus(),
    clearNotices: (): void => history.clearNotices(),
    loadLatest: async (): Promise<HistoryPage> => {
      const [page, held] = await Promise.all([history.loadLatest(), readMark()]);
      learn(page.messages);
      if (!decided) {
        mark = held;
        decided = true;
        onOpening(openingFor(page.messages.map(openingMessage), held));
      }
      return page;
    },
    loadOlder: async (cursor: Parameters<HistoryPort['loadOlder']>[0]): Promise<HistoryPage> => {
      const page: HistoryPage = await history.loadOlder(cursor);
      learn(page.messages);
      return page;
    },
    subscribe: (listener: (event: HistoryEvent) => void): (() => void) =>
      history.subscribe((event: HistoryEvent): void => { learnEvent(event); listener(event); }),
    // The read is what reads the conversation's notices: a notice that is its own record (a node
    // channel's) is read here, with the messages, and not on a layout change that reads nothing.
    markRead: async (messageIds: readonly string[] | null): Promise<void> => {
      advance(messageIds);
      await history.markRead(messageIds);
      history.clearNotices();
    },
  };
}
