/**
 * The production tab memory over a Map instead of IndexedDB (absent in jsdom): every rule, the
 * codec and the lock turns are the real ones; only where the record sits is replaced. Values are
 * round-tripped through structuredClone, as IndexedDB does. Two stores given one `records` Map and
 * one lock set are two windows of one browser.
 */
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import { tabMemoryStore, type TabMemoryStore } from '../../tab-memory-store';

export function memoryTabMemory(records: Map<string, unknown> = new Map<string, unknown>(), locks: ExclusiveLocks = memoryExclusiveLocks()): TabMemoryStore {
  let clock: number = 0;
  return tabMemoryStore({
    records: {
      keyOf: (account: bigint): string => `tabs:${account.toString()}`,
      keys: async (): Promise<readonly string[]> => [...records.keys()],
      get: async (key: string): Promise<unknown> => (records.has(key) ? structuredClone(records.get(key)) : undefined),
      put: async (key: string, value: unknown): Promise<void> => { records.set(key, structuredClone(value)); },
    },
    locks,
    now: (): number => { clock += 1; return clock; },
    report: (error: unknown): void => { throw error; },
  });
}
