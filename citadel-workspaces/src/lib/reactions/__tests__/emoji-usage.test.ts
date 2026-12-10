/**
 * The reaction bar puts this device's most used emojis first, with defaults before any use.
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_FREQUENT, NO_USAGE, frequentEmojis, parseUsage, recordUse, type EmojiUsage } from '../emoji-usage';
import { emojiUsageStore, type EmojiUsageStore } from '../emoji-usage-store';

const used = (...emojis: string[]): EmojiUsage => emojis.reduce(recordUse, NO_USAGE);

describe('the most used emojis', () => {
  it('are the defaults before any use', () => {
    expect(frequentEmojis(NO_USAGE)).toEqual([...DEFAULT_FREQUENT]);
  });

  it('put the most used first and top up from the defaults', () => {
    expect(frequentEmojis(used('🚀', '🚀', '🔥'))).toEqual(['🚀', '🔥', '👍', '❤️']);
  });

  it('reorder as the counts change', () => {
    expect(frequentEmojis(used('🔥', '🚀', '🚀'))[0]).toBe('🚀');
    expect(frequentEmojis(used('🔥', '🚀', '🚀', '🔥', '🔥'))[0]).toBe('🔥');
  });

  it('break ties in picker order', () => {
    expect(frequentEmojis(used('🎉', '👍')).slice(0, 2)).toEqual(['👍', '🎉']);
  });

  it('count nothing outside the set', () => {
    expect(recordUse(NO_USAGE, 'not an emoji')).toBe(NO_USAGE);
    expect(parseUsage({ '👍': 2, '🦄': 9, '❤️': -1, '😂': 'x' })).toEqual({ '👍': 2 });
    expect(parseUsage(null)).toEqual({});
  });
});

describe('the device store', () => {
  it('adds a use made before the stored counts arrived, instead of losing it under them', async () => {
    let release: (value: unknown) => void = () => undefined;
    const written: EmojiUsage[] = [];
    const store: EmojiUsageStore = emojiUsageStore({ read: () => new Promise((r) => { release = r; }), write: async (u) => { written.push(u); } });
    store.record('🚀');
    release({ '🚀': 2, '🔥': 1 });
    await store.load();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.value.get()).toEqual({ '🚀': 3, '🔥': 1 });
    expect(written.at(-1)).toEqual({ '🚀': 3, '🔥': 1 });
  });
});
