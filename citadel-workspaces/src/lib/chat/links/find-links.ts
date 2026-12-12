/**
 * The web and email addresses in text as it was typed, where each starts and ends, and where it
 * goes. Markdown messages get theirs from GFM; this gives plain ones the same, by the same rules:
 * `http(s)://`, `www.` and `name@domain`, ending before punctuation that closes the sentence.
 *
 * The text is a peer's, so every step is linear in its length: no pattern here can backtrack.
 */
export interface LinkSpan {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}

const TOKEN: RegExp = /[^\s<>]+/g;
const WEB_START: RegExp = /https?:\/\/|www\./gi;
const EMAIL: RegExp = /^[\w.+-]{1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){1,8}$/i;
const LETTER_OR_DIGIT: RegExp = /[\p{L}\p{N}]/u;
const CLOSES_THE_SENTENCE: ReadonlySet<string> = new Set([...'?!.,:;*_~\'"`|”’»…']);
const PAIRS: ReadonlyMap<string, string> = new Map([[')', '('], [']', '['], ['}', '{']]);

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** `text` without the punctuation after it; a closing bracket stays where the address opened one. */
function withoutTrailing(text: string): string {
  const unopened: Map<string, number> = new Map([...PAIRS].map(([close, open]) => [close, count(text, close) - count(text, open)]));
  let end: number = text.length;
  for (; end > 0; end -= 1) {
    const last: string = text[end - 1];
    const surplus: number | undefined = unopened.get(last);
    if (surplus !== undefined && surplus > 0) unopened.set(last, surplus - 1);
    else if (!CLOSES_THE_SENTENCE.has(last)) break;
  }
  return text.slice(0, end);
}

function webAddress(text: string): string | null {
  const href: string = /^www\./i.test(text) ? `http://${text}` : text;
  try {
    return LETTER_OR_DIGIT.test(new URL(href).hostname) && !/^www\.?$/i.test(text) ? href : null;
  } catch {
    // Not an address the browser can parse, so not one it could open: the text stays text.
    return null;
  }
}

function linkIn(token: string, at: number): LinkSpan | null {
  for (const match of token.matchAll(WEB_START)) {
    if (match.index > 0 && LETTER_OR_DIGIT.test(token[match.index - 1])) continue;
    const text: string = withoutTrailing(token.slice(match.index));
    const href: string | null = webAddress(text);
    return href === null ? null : { start: at + match.index, end: at + match.index + text.length, href };
  }
  const opening: number = token.length - token.replace(/^[("'[{*_]+/, '').length;
  const email: string = withoutTrailing(token.slice(opening));
  return EMAIL.test(email) ? { start: at + opening, end: at + opening + email.length, href: `mailto:${email}` } : null;
}

export function findLinks(text: string): LinkSpan[] {
  return [...text.matchAll(TOKEN)].flatMap((token: RegExpExecArray): LinkSpan[] => {
    const link: LinkSpan | null = linkIn(token[0], token.index);
    return link === null ? [] : [link];
  });
}
