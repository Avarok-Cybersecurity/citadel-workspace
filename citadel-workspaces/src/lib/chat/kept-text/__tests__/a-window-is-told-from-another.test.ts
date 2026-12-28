/** The Web Locks a window holds: the lock manager is a double with the browser's rules, for jsdom has none. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSaidForTests, NOTHING_KEPT, sayOnceThatNothingIsKept } from '../said-once';
import type { TextWindows } from '../text-keeper';
import { textWindows, WINDOW_NAME_KEY } from '../text-windows';

interface Locks { manager: LockManager; held: Set<string> }

function newLocks(): Locks {
  const held: Set<string> = new Set();
  const request = async (name: string, a: unknown, b?: unknown): Promise<unknown> => {
    const run: () => Promise<unknown> = (b ?? a) as () => Promise<unknown>;
    const signal: AbortSignal | undefined = (b === undefined ? undefined : (a as { signal?: AbortSignal }).signal);
    while (held.has(name)) {
      if (signal?.aborted) throw signal.reason;
      await new Promise<void>((r): void => { setTimeout(r, 5); });
    }
    held.add(name);
    try { return await run(); } finally { held.delete(name); }
  };
  const manager: LockManager = { request, query: async () => ({ held: [...held].map((name: string) => ({ name })) }) } as unknown as LockManager;
  return { manager, held };
}

const newTab = (): Map<string, string> => new Map();
const storageOf = (tab: Map<string, string>): Parameters<typeof textWindows>[1] => ({
  getItem: (k) => tab.get(k) ?? null, setItem: (k, v): void => { tab.set(k, v); }, removeItem: (k): void => { tab.delete(k); },
});

describe('a window that keeps text', () => {
  it('is itself again after a reload', async () => {
    const [locks, tab]: [Locks, Map<string, string>] = [newLocks(), newTab()];
    const { name, returned } = await textWindows(locks.manager, storageOf(tab)).self();
    expect([returned, await textWindows(locks.manager, storageOf(newTab())).open()]).toEqual([false, new Set([name])]);
    locks.held.clear();
    expect(await textWindows(locks.manager, storageOf(tab)).self()).toEqual({ name, returned: true });
  });

  it('takes a name of its own where a duplicated tab brought one that is in use', async () => {
    const [locks, tab]: [Locks, Map<string, string>] = [newLocks(), newTab()];
    const first: TextWindows = textWindows(locks.manager, storageOf(tab));
    const { name } = await first.self();
    const copy: { name: string; returned: boolean } = await textWindows(locks.manager, storageOf(new Map(tab))).self();
    expect([copy.returned, copy.name === name]).toEqual([false, false]);
    expect((await first.open()).size).toBe(2);
    expect(tab.get(WINDOW_NAME_KEY)).toBe(name);
  });

  it('cannot be told from another without locks', async () => {
    await expect(textWindows(undefined, null).self()).rejects.toThrow('no Web Locks');
  });
});

describe('a browser that keeps nothing', () => {
  beforeEach((): void => { localStorage.clear(); clearSaidForTests(); });

  it('says so once, over its windows too', () => {
    const say: ReturnType<typeof vi.fn<(text: string) => void>> = vi.fn<(text: string) => void>();
    sayOnceThatNothingIsKept(say);
    sayOnceThatNothingIsKept(say);
    clearSaidForTests(); // the next window
    sayOnceThatNothingIsKept(say);
    expect(say.mock.calls).toEqual([[NOTHING_KEPT]]);
  });
});
