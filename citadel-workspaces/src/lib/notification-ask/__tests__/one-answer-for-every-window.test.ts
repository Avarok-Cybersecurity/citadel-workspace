/**
 * Answered in one window is answered in all, and after a reload. Real: the store, the record and a
 * BroadcastChannel (Node's own). Faked: IndexedDB, as a Map behind the store's two calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BroadcastChannel as NodeBroadcastChannel } from 'node:worker_threads';
import { afterNotNow } from '../ask-record';

type Store = typeof import('../answer-store');
const disk: Map<string, unknown> = new Map<string, unknown>();
const stops: Array<() => void> = [];

async function openWindow(now: number): Promise<Store> {
  vi.resetModules();
  const store: Store = await import('../answer-store');
  stops.push(store.startAskRecord({
    get: async (key: string): Promise<unknown> => disk.get(key),
    put: async (key: string, value: unknown): Promise<void> => { disk.set(key, value); },
    channel: new NodeBroadcastChannel(store.ASK_CHANNEL) as unknown as BroadcastChannel,
    now: (): number => now,
  }));
  await vi.waitFor((): void => expect(store.askRecord.get()).not.toBeNull());
  return store;
}

beforeEach((): void => disk.clear());
afterEach((): void => { for (const stop of stops.splice(0)) stop(); });

describe('one answer for the browser', () => {
  it('reaches a window that is already open, and one opened later', async () => {
    const first: Store = await openWindow(1);
    const second: Store = await openWindow(1);
    first.answerAsk(afterNotNow);
    expect(first.askRecord.get()).toEqual({ state: 'later', at: 1 });
    await vi.waitFor((): void => expect(second.askRecord.get()).toEqual({ state: 'later', at: 1 }));
    expect((await openWindow(2)).askRecord.get()).toEqual({ state: 'later', at: 1 });
  });

  it('starts from what a phone answered before this question existed', async () => {
    disk.set('mobile-onboarding:record', { notifications: 'skipped' });
    expect((await openWindow(7)).askRecord.get()).toEqual({ state: 'later', at: 7 });
  });
});
