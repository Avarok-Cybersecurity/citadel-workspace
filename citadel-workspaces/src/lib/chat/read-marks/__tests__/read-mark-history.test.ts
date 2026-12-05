/**
 * The read mark moves where the pane says "read", and the opening is decided from the mark held
 * before that -- never from one the opening itself just wrote.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { withReadMark } from '../read-mark-history';
import { readMarkKey, readMarkStore, type ReadMarkStore } from '../read-mark-store';
import type { Opening, ReadMark } from '@/lib/chat-scroll/opening';
import type { ChatMessage, HistoryEvent, HistoryPort } from '@/lib/chat/transport/chat-transport';

const message = (id: string, timestamp: number, own: boolean = false): ChatMessage => ({
  id, timestamp, content: id, index: 0, status: 'sent', message_type: 'text',
  author: { own, name: own ? 'me' : 'ada', username: own ? null : 'ada' }, share: null,
} as ChatMessage);

interface FakeHistory { port: HistoryPort; emit: (e: HistoryEvent) => void; markRead: Mock<(ids: readonly string[] | null) => Promise<void>> }

function fakeHistory(page: ChatMessage[]): FakeHistory {
  const listeners: Array<(e: HistoryEvent) => void> = [];
  const markRead: FakeHistory['markRead'] = vi.fn(async (): Promise<void> => undefined);
  return {
    port: {
      loadLatest: async () => ({ messages: page, older: null }),
      loadOlder: async () => ({ messages: [], older: null }),
      cached: () => [],
      subscribe: (l) => { listeners.push(l); return (): void => undefined; },
      markRead,
      focus: () => (): void => undefined,
      clearNotices: (): void => undefined,
    },
    emit: (e: HistoryEvent): void => { for (const l of listeners) l(e); },
    markRead,
  };
}

function memoryStore(): { store: ReadMarkStore; held: Map<string, unknown> } {
  const held: Map<string, unknown> = new Map<string, unknown>();
  return { held, store: readMarkStore({ read: async (k: string) => held.get(k), write: async (k: string, v: ReadMark) => { held.set(k, v); } }) };
}

const KEY: string = readMarkKey(1n, 'node:general');
const PAGE: ChatMessage[] = [message('a', 1), message('b', 2), message('c', 3)];

describe('opening a chat', () => {
  it('decides from the stored mark, before the page is handed back', async () => {
    const { store, held } = memoryStore();
    held.set(KEY, { messageId: 'a', at: 1 });
    const decided: Opening[] = [];
    const port: HistoryPort = withReadMark(fakeHistory(PAGE).port, { store, key: KEY, onOpening: (o) => decided.push(o), report: vi.fn() });
    await port.loadLatest();
    expect(decided).toEqual([{ kind: 'unread', firstUnreadId: 'b', count: 2 }]);
  });

  it('ignores a read made before the opening is decided: that is the pane mounting, not the reader', async () => {
    const { store, held } = memoryStore();
    held.set(KEY, { messageId: 'a', at: 1 });
    const fake: FakeHistory = fakeHistory(PAGE);
    const decided: Opening[] = [];
    const port: HistoryPort = withReadMark(fake.port, { store, key: KEY, onOpening: (o) => decided.push(o), report: vi.fn() });
    port.subscribe(() => undefined);
    fake.emit({ kind: 'arrived', message: message('c', 3), incoming: true });
    await port.markRead(null);
    expect(held.get(KEY)).toEqual({ messageId: 'a', at: 1 });
    expect(fake.markRead).toHaveBeenCalledWith(null); // the transport is still told
    await port.loadLatest();
    expect(decided).toEqual([{ kind: 'unread', firstUnreadId: 'b', count: 2 }]);
  });

  it('a stored mark that cannot be read opens the chat at the newest, and says why', async () => {
    const report: Mock<(error: unknown) => void> = vi.fn();
    const failing: ReadMarkStore = { get: async () => { throw new Error('blocked'); }, put: async () => undefined };
    const decided: Opening[] = [];
    await withReadMark(fakeHistory(PAGE).port, { store: failing, key: KEY, onOpening: (o) => decided.push(o), report }).loadLatest();
    expect(decided).toEqual([{ kind: 'latest' }]);
    expect(report).toHaveBeenCalled();
  });
});

describe('reading', () => {
  it('moves the mark to the newest message read, and keeps it', async () => {
    const { store, held } = memoryStore();
    const fake: FakeHistory = fakeHistory(PAGE);
    const port: HistoryPort = withReadMark(fake.port, { store, key: KEY, onOpening: vi.fn(), report: vi.fn() });
    await port.loadLatest();
    await port.markRead(null);
    expect(held.get(KEY)).toEqual({ messageId: 'c', at: 3 });
  });

  it('moves it to an arrival read by id', async () => {
    const { store, held } = memoryStore();
    const fake: FakeHistory = fakeHistory(PAGE);
    const port: HistoryPort = withReadMark(fake.port, { store, key: KEY, onOpening: vi.fn(), report: vi.fn() });
    port.subscribe(() => undefined);
    await port.loadLatest();
    fake.emit({ kind: 'arrived', message: message('d', 4), incoming: true });
    await port.markRead(['d']);
    expect(held.get(KEY)).toEqual({ messageId: 'd', at: 4 });
  });

  it('keeps one mark per session: another account in this browser has its own', async () => {
    const { store, held } = memoryStore();
    held.set(readMarkKey(2n, 'node:general'), { messageId: 'a', at: 1 });
    const port: HistoryPort = withReadMark(fakeHistory(PAGE).port, { store, key: KEY, onOpening: vi.fn(), report: vi.fn() });
    await port.loadLatest();
    await port.markRead(null);
    expect(held.get(readMarkKey(2n, 'node:general'))).toEqual({ messageId: 'a', at: 1 });
    expect(readMarkKey(1n, 'node:general')).not.toBe(readMarkKey(2n, 'node:general'));
  });

  it('keeps nothing without a session', async () => {
    const { store, held } = memoryStore();
    const port: HistoryPort = withReadMark(fakeHistory(PAGE).port, { store, key: null, onOpening: vi.fn(), report: vi.fn() });
    await port.loadLatest();
    await port.markRead(null);
    expect(held.size).toBe(0);
  });
});

describe('the store', () => {
  it('ignores what is not a mark', async () => {
    const store: ReadMarkStore = readMarkStore({ read: async () => ({ messageId: 7 }), write: async () => undefined });
    expect(await store.get(KEY)).toBeNull();
  });
});
