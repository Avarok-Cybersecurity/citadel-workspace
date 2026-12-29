/**
 * An app's text as the page shows it: every character that draws nothing or turns the writing
 * direction is written out by its code point, so a line cannot read as something it is not.
 * Lines and tabs stay; so do the joiner and the picture selector inside an emoji.
 */

/** Unicode's own list of characters with nothing to draw, with controls, line separators and halves of a pair. */
const UNSEEN: RegExp = /[\p{Cc}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Cs}\ufff9-\ufffb]/gu;
const EMOJI_BEFORE: RegExp = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]$/u;
const EMOJI_AFTER: RegExp = /^\p{Extended_Pictographic}/u;

const named = (char: string): string => `[U+${(char.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}]`;

/** Two code units reach back over a surrogate pair. */
function insideEmoji(char: string, at: number, text: string): boolean {
  if (char === '\ufe0f') return /\p{Extended_Pictographic}$/u.test(text.slice(Math.max(0, at - 2), at));
  return char === '\u200d' && EMOJI_BEFORE.test(text.slice(Math.max(0, at - 2), at)) && EMOJI_AFTER.test(text.slice(at + 1, at + 3));
}

export function visibleText(text: string): string {
  const lines: string = text.replace(/\r\n?/g, '\n');
  return lines.replace(UNSEEN, (char: string, at: number): string => (char === '\n' || char === '\t' || insideEmoji(char, at, lines) ? char : named(char)));
}

/** For a name, a heading or a button: one line. */
export const visibleLine = (text: string): string => visibleText(text.replace(/[\s\u2028\u2029]+/g, ' ')).trim();
