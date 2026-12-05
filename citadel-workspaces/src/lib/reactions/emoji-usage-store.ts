/**
 * This device's reaction counts, held once for every bubble and kept in IndexedDB.
 *
 * Read lazily, the first time a bar needs it; written after each use. One value for the whole
 * page, so every open menu ranks the same way and a use in one chat reorders the bar in another.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { dbGet, dbPut } from '@/lib/storage-utils';
import { debugLog } from '@/lib/debug-config';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { NO_USAGE, parseUsage, recordUse, type EmojiUsage } from './emoji-usage';

export const EMOJI_USAGE_KEY: string = 'reaction-emoji-usage';

export interface EmojiUsageBackend {
  read(): Promise<unknown>;
  write(usage: EmojiUsage): Promise<void>;
}

export interface EmojiUsageStore {
  readonly value: ValueStore<EmojiUsage>;
  /** Reads the stored counts once; later calls return the same read. */
  load(): Promise<void>;
  /** Counts one more use of `emoji` and keeps it. */
  record(emoji: string): void;
}

export function emojiUsageStore(backend: EmojiUsageBackend): EmojiUsageStore {
  const value: ValueStore<EmojiUsage> = createValueStore<EmojiUsage>('emoji usage', NO_USAGE);
  let loading: Promise<void> | null = null;
  const report = (error: unknown): void => debugLog('EmojiUsage', 'Reaction counts unavailable:', error);
  const load = (): Promise<void> => {
    loading ??= backend.read()
      // A use recorded before the read landed is added to what was stored, not lost under it.
      .then((stored: unknown): void => {
        const held: EmojiUsage = value.get();
        let merged: EmojiUsage = parseUsage(stored);
        for (const [emoji, times] of Object.entries(held)) for (let i: number = 0; i < times; i += 1) merged = recordUse(merged, emoji);
        value.set(merged);
      })
      .catch(report);
    return loading;
  };
  return {
    value,
    load,
    record: (emoji: string): void => {
      const next: EmojiUsage = recordUse(value.get(), emoji);
      value.set(next);
      void load().then((): Promise<void> => backend.write(value.get())).catch(report);
    },
  };
}

export const browserEmojiUsage: EmojiUsageStore = emojiUsageStore({
  read: (): Promise<unknown> => dbGet<unknown>('keyValue', EMOJI_USAGE_KEY),
  write: (usage: EmojiUsage): Promise<void> => dbPut('keyValue', EMOJI_USAGE_KEY, usage),
});

export function useEmojiUsage(store: EmojiUsageStore): EmojiUsage {
  useEffect((): void => { void store.load(); }, [store]);
  return useSyncExternalStore(store.value.subscribe, store.value.get);
}
