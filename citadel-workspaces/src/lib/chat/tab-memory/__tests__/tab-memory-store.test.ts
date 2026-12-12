/**
 * The kept tabs through the real device-record seam (lib/document-replica-cache.ts): a reload is
 * a new store over the same records, two windows are two stores over them, and sign-out is the
 * seam's own forgetAccountDocuments. Only storage-utils (IndexedDB, absent in jsdom) is replaced,
 * by the structured-clone Map the device-record tests share.
 */
import { describe, expect, it, vi } from 'vitest';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import type { ChatPlace } from '@/lib/chat/recent/chat-place';

const store: Map<string, unknown> = vi.hoisted((): Map<string, unknown> => new Map<string, unknown>());
vi.mock('@/lib/storage-utils', async () => (await import('@/lib/storage/__tests__/doubles/memory-storage')).memoryStorageUtils(store));

const { chatTabsKey, chatTabsKeys, forgetAccountDocuments, localRecordGet, localRecordPut } = await import('@/lib/document-replica-cache');
const { tabMemoryStore } = await import('../tab-memory-store');
type Store = import('../tab-memory-store').TabMemoryStore;
type TabMemoryPort = import('../tab-memory-store').TabMemoryPort;
type TabState = import('../tab-memory-rules').TabState;

const ALICE: bigint = 7n;
const BOB: bigint = 9n;
const WITH_BOB: ChatPlace = { kind: 'peer', cid: BOB };
const ROOM: ChatPlace = { kind: 'node', nodeId: 'n1', channelId: 'room' };
const doc = (id: string): { readonly id: string; readonly title: string } => ({ id, title: `Doc ${id}` });

/** One window's store: windows of one browser share the records and the lock manager. */
function windowOf(locks: ExclusiveLocks, reports: unknown[] = []): Store {
  let clock: number = 0;
  return tabMemoryStore({
    records: { keyOf: chatTabsKey, keys: chatTabsKeys, get: localRecordGet, put: localRecordPut },
    locks, now: (): number => { clock += 1; return clock; }, report: (e: unknown): void => { reports.push(e); },
  });
}

describe('the tabs kept on this device', () => {
  it('keeps the order a drag left and the tab in front across a reload', async () => {
    store.clear();
    const before: Store = windowOf(memoryExclusiveLocks());
    const chat: TabMemoryPort = before.forChat(ALICE, WITH_BOB);
    for (const id of ['a', 'b', 'c']) await chat.change({ kind: 'open', tab: doc(id) });
    await chat.change({ kind: 'move', id: 'c', to: 0 });
    await chat.change({ kind: 'activate', id: 'a' });

    const reloaded: TabState = await windowOf(memoryExclusiveLocks()).forChat(ALICE, WITH_BOB).load();
    expect(reloaded.tabs.map((t: { id: string }): string => t.id)).toEqual(['c', 'a', 'b']);
    expect(reloaded.active).toBe('a');
  });

  it('loses neither window\'s tab when two windows change the same chat at once', async () => {
    store.clear();
    const locks: ExclusiveLocks = memoryExclusiveLocks();
    const one: TabMemoryPort = windowOf(locks).forChat(ALICE, WITH_BOB);
    const two: TabMemoryPort = windowOf(locks).forChat(ALICE, WITH_BOB);
    await one.change({ kind: 'open', tab: doc('a') });
    await Promise.all([
      one.change({ kind: 'open', tab: doc('b') }),
      two.change({ kind: 'open', tab: doc('c') }),
      two.change({ kind: 'open', tab: doc('a') }),
      one.change({ kind: 'move', id: 'a', to: 5 }),
    ]);
    const ids: string[] = (await one.load()).tabs.map((t: { id: string }): string => t.id);
    expect([...ids].sort()).toEqual(['a', 'b', 'c']);
    expect(ids).toEqual(['b', 'c', 'a']);
  });

  it('keeps each account and each chat apart', async () => {
    store.clear();
    const device: Store = windowOf(memoryExclusiveLocks());
    await device.forChat(ALICE, WITH_BOB).change({ kind: 'open', tab: doc('a') });
    expect((await device.forChat(BOB, WITH_BOB).load()).tabs).toEqual([]);
    expect((await device.forChat(ALICE, ROOM).load()).tabs).toEqual([]);
  });

  it('is removed with the account\'s other local records on sign-out', async () => {
    store.clear();
    const device: Store = windowOf(memoryExclusiveLocks());
    await device.forChat(ALICE, WITH_BOB).change({ kind: 'open', tab: doc('a') });
    await device.forChat(BOB, ROOM).change({ kind: 'open', tab: doc('r') });
    await forgetAccountDocuments(ALICE);
    expect(store.has(chatTabsKey(ALICE))).toBe(false);
    expect((await device.forChat(ALICE, WITH_BOB).load()).tabs).toEqual([]);
    expect((await device.forChat(BOB, ROOM).load()).tabs.map((t: { id: string }): string => t.id)).toEqual(['r']);
  });

  it('forgets a deleted space\'s chat and pane for every account, and nothing else', async () => {
    store.clear();
    const device: Store = windowOf(memoryExclusiveLocks());
    await device.forChat(ALICE, ROOM).change({ kind: 'open', tab: doc('r') });
    await device.forChat(BOB, ROOM).change({ kind: 'open', tab: doc('r') });
    await device.forPane(ALICE, 'n1').change({ kind: 'activate', id: 'chat' });
    await device.forChat(ALICE, WITH_BOB).change({ kind: 'open', tab: doc('a') });
    await device.forgetNodes(['n1']);
    expect((await device.forChat(ALICE, ROOM).load()).tabs).toEqual([]);
    expect((await device.forChat(BOB, ROOM).load()).tabs).toEqual([]);
    expect((await device.forPane(ALICE, 'n1').load()).active).toBeNull();
    expect((await device.forChat(ALICE, WITH_BOB).load()).tabs.map((t: { id: string }): string => t.id)).toEqual(['a']);
  });

  it('starts again, and says so, when the record is in another layout', async () => {
    store.clear();
    store.set(chatTabsKey(ALICE), { store_version: 99, chats: [] });
    const reports: unknown[] = [];
    const chat: TabMemoryPort = windowOf(memoryExclusiveLocks(), reports).forChat(ALICE, WITH_BOB);
    expect((await chat.load()).tabs).toEqual([]);
    await chat.change({ kind: 'open', tab: doc('a') });
    expect((await chat.load()).tabs.map((t: { id: string }): string => t.id)).toEqual(['a']);
    expect(String(reports[0])).toContain('another layout');
  });

  it('refuses the device-wide cid 0', () => {
    expect(() => windowOf(memoryExclusiveLocks()).forChat(0n, WITH_BOB)).toThrow('signed-in account');
  });
});
