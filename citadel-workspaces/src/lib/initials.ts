/**
 * The initials for a name: the first letter of its first and last words outside brackets, or the
 * one letter of a single word, or "?" when there is nothing to take one from.
 *
 * Letters only: "Thomas Braun (Mobile)" is "TB", not "T(", and an emoji or a quote mark is never an
 * initial. A name with no letter at all ("2026") gives its first digit; one that is all brackets
 * ("(Mobile)") is read from inside them.
 *
 * One rule for every avatar fallback and workspace badge. There were three
 * copies that disagreed: a person named "Ada Byron Lovelace" was "AL" in the
 * member list and "AB" in a call tile, and a blank name was "?" in one and "??"
 * in the other.
 */
const OPENING: ReadonlySet<string> = new Set(['(', '[', '{', '（', '［', '【']);
const CLOSING: ReadonlySet<string> = new Set([')', ']', '}', '）', '］', '】']);

/** The name without its bracketed parts, nested or left open; a bracket still separates words. */
function outsideBrackets(name: string): string {
  let depth: number = 0;
  let kept: string = '';
  for (const char of name) {
    if (OPENING.has(char)) { depth += 1; kept += ' '; }
    else if (CLOSING.has(char)) { depth = Math.max(0, depth - 1); kept += ' '; }
    else if (depth === 0) kept += char;
  }
  return kept;
}

function fromWords(text: string, kind: RegExp): string | null {
  const found: string[] = text.split(/\s+/).flatMap((word: string): string[] => word.match(kind)?.slice(0, 1) ?? []);
  const first: string | undefined = found[0];
  const last: string | undefined = found[found.length - 1];
  if (first === undefined || last === undefined) return null;
  return (found.length === 1 ? first : first + last).toUpperCase();
}

export function initialsOf(name: string): string {
  // Wire data reaches here typed as string and sometimes absent; every copy this replaces guarded it.
  if (!name) return '?';
  // Composed, so an accent typed as its own code point stays on its letter.
  const whole: string = name.normalize('NFC');
  return fromWords(outsideBrackets(whole), /\p{L}/u) ?? fromWords(whole, /\p{L}/u) ?? fromWords(whole, /\p{N}/u) ?? '?';
}
