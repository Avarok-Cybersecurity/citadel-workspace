/**
 * Which reactions this device uses most, for the reaction bar's first places.
 *
 * Pure: a count per emoji in, a ranking out. Kept per device, never synced: it is a shortcut,
 * not a preference anyone else needs. Before there is any history the bar shows DEFAULT_FREQUENT.
 */
import { REACTION_EMOJIS } from './reaction-emojis';

/** How many emojis the bar offers before "+". */
export const FREQUENT_COUNT: number = 4;

/** The bar before this device has reacted with anything. */
export const DEFAULT_FREQUENT: readonly string[] = ['👍', '❤️', '😂', '🎉'];

/** Times each emoji was added as a reaction on this device. */
export type EmojiUsage = Readonly<Record<string, number>>;

export const NO_USAGE: EmojiUsage = {};

export function recordUse(usage: EmojiUsage, emoji: string): EmojiUsage {
  if (!REACTION_EMOJIS.includes(emoji)) return usage;
  return { ...usage, [emoji]: (usage[emoji] ?? 0) + 1 };
}

const rank = (emoji: string): number => REACTION_EMOJIS.indexOf(emoji);

/** The most used first (ties in picker order), topped up from the defaults. */
export function frequentEmojis(usage: EmojiUsage, count: number = FREQUENT_COUNT): string[] {
  const used: string[] = Object.keys(usage)
    .filter((emoji: string): boolean => REACTION_EMOJIS.includes(emoji) && usage[emoji] > 0)
    .sort((a: string, b: string): number => usage[b] - usage[a] || rank(a) - rank(b));
  const filled: string[] = [...used, ...DEFAULT_FREQUENT.filter((e: string): boolean => !used.includes(e))];
  return filled.slice(0, count);
}

/** What was stored, kept only where it is a count for an emoji in the set. */
export function parseUsage(value: unknown): EmojiUsage {
  if (typeof value !== 'object' || value === null) return NO_USAGE;
  const kept: Record<string, number> = {};
  for (const [emoji, times] of Object.entries(value as Record<string, unknown>)) {
    if (REACTION_EMOJIS.includes(emoji) && typeof times === 'number' && Number.isInteger(times) && times > 0) kept[emoji] = times;
  }
  return kept;
}
