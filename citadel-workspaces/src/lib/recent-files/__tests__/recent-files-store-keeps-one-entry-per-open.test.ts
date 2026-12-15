/**
 * The recent files store: kept per account, read back by a new store over the same database, one
 * entry per open. A second report of the same file inside the window (a double mount, a re-render)
 * is not a second open.
 *
 * Doubles, and why: jsdom has no IndexedDB and fake-indexeddb is not a dependency, so the backend
 * is a Map that stores through structuredClone, the algorithm IndexedDB itself stores with (a CID
 * kept as a bigint comes back a bigint, a function would throw). The lock is a queue: one window.
 */
import { describe, expect, it } from 'vitest';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import { recentFilesStore, type RecentFilesBackend, type RecentFilesStore } from '../recent-files-store';
import type { RecentFile } from '../recent-file';

const WINDOW_MS: number = 1_000;

function memoryBackend(): RecentFilesBackend & { readonly kept: Map<string, unknown> } {
  const kept: Map<string, unknown> = new Map<string, unknown>();
  return {
    kept,
    read: (key: string): Promise<unknown> => Promise.resolve(structuredClone(kept.get(key))),
    write: (key: string, value: unknown): Promise<void> => { kept.set(key, structuredClone(value)); return Promise.resolve(); },
  };
}

function queueLocks(): ExclusiveLocks {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run: <T>(_name: string, step: () => Promise<T>): Promise<T> => {
      const next: Promise<T> = tail.then(step, step);
      tail = next.catch((): void => undefined);
      return next;
    },
  };
}

function setup(backend: RecentFilesBackend = memoryBackend()): { store: RecentFilesStore; clock: { at: number } } {
  const clock: { at: number } = { at: 10_000 };
  return { store: recentFilesStore({ backend, locks: queueLocks(), now: (): number => clock.at, windowMs: WINDOW_MS }), clock };
}

const opened = (path: string, cid: bigint | null = null): Omit<RecentFile, 'openedAt'> => ({
  target: cid === null ? { kind: 'server' } : { kind: 'peer', cid }, path, name: path.slice(1), peerName: null, app: 'docs',
});

const ME: bigint = 7n;

describe('the recent files store', () => {
  it('is read back by a new store over the same database, newest first, a peer CID still a bigint', async () => {
    const backend: RecentFilesBackend = memoryBackend();
    const first: { store: RecentFilesStore; clock: { at: number } } = setup(backend);
    await first.store.noteOpened(ME, opened('/a.docx'));
    first.clock.at += 5_000;
    await first.store.noteOpened(ME, opened('/b.docx', 4n));
    const again: RecentFile[] = [...await setup(backend).store.list(ME)];
    expect(again.map((f) => f.path)).toEqual(['/b.docx', '/a.docx']);
    expect(again[0]?.target).toEqual({ kind: 'peer', cid: 4n });
  });

  it('keeps each account its own list', async () => {
    const { store } = setup();
    await store.noteOpened(ME, opened('/mine.docx'));
    expect(await store.list(8n)).toEqual([]);
  });

  it('counts a second report of the same file inside the window once', async () => {
    const { store, clock } = setup();
    expect(await store.noteOpened(ME, opened('/a.docx'))).toBe(true);
    clock.at += WINDOW_MS - 1;
    expect(await store.noteOpened(ME, opened('/a.docx'))).toBe(false);
    expect((await store.list(ME))[0]?.openedAt).toBe(10_000);
  });

  it('counts the same file opened again after the window, and moves it to the top', async () => {
    const { store, clock } = setup();
    await store.noteOpened(ME, opened('/a.docx'));
    clock.at += 10;
    await store.noteOpened(ME, opened('/b.docx'));
    clock.at += WINDOW_MS;
    expect(await store.noteOpened(ME, opened('/a.docx'))).toBe(true);
    expect((await store.list(ME)).map((f) => f.path)).toEqual(['/a.docx', '/b.docx']);
  });

  it('records two reports racing each other once', async () => {
    const { store } = setup();
    const both: boolean[] = await Promise.all([store.noteOpened(ME, opened('/a.docx')), store.noteOpened(ME, opened('/a.docx'))]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await store.list(ME)).toHaveLength(1);
  });

  it('removes a file and tells its listeners', async () => {
    const { store } = setup();
    const heard: bigint[] = [];
    store.subscribe((account: bigint): void => { heard.push(account); });
    await store.noteOpened(ME, opened('/a.docx'));
    await store.remove(ME, { target: { kind: 'server' }, path: '/a.docx' });
    expect(await store.list(ME)).toEqual([]);
    expect(heard).toEqual([ME, ME]);
  });

  it('refuses the device-wide cid 0', async () => {
    const { store } = setup();
    await expect(store.noteOpened(0n, opened('/a.docx'))).rejects.toThrow(/account/);
  });
});
