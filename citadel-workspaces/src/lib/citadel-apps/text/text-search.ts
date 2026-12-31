/** Looking through a field's text: how much there is of it, and where a word is. Pure. */

export interface TextCount { readonly lines: number; readonly words: number }

/** As a person counts: an empty text has one line, and no words. */
export function countText(text: string): TextCount {
  let [lines, words, inWord]: [number, number, boolean] = [1, 0, false];
  for (let i: number = 0; i < text.length; i += 1) {
    const unit: number = text.charCodeAt(i);
    if (unit === 10) lines += 1;
    const space: boolean = unit <= 32 || unit === 0xa0 || unit === 0x2028 || unit === 0x3000;
    if (!space && !inWord) words += 1;
    inWord = !space;
  }
  return { lines, words };
}

const counted = (n: number, one: string): string => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;
export const countSaid = ({ lines, words }: TextCount): string => `${counted(lines, 'line')} · ${counted(words, 'word')}`;

/** The start of every place `wanted` is at, in any case, none overlapping the last. */
export function placesOf(text: string, wanted: string): number[] {
  if (wanted === '') return [];
  // Escaped, so what is looked for is text and never a pattern; matched in place, so a letter whose other case is longer moves nothing.
  const every: RegExp = new RegExp(wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  return [...text.matchAll(every)].map((m: RegExpMatchArray): number => m.index ?? 0);
}

/** Which place comes next from `at`, going round. */
export function nextPlace(places: readonly number[], at: number, back: boolean): number {
  const next: number = back ? places.findLastIndex((p: number): boolean => p < at) : places.findIndex((p: number): boolean => p >= at);
  return next === -1 ? (back ? places.length - 1 : 0) : next;
}
