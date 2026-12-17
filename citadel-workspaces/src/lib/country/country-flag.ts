/**
 * A relay's country, as its operator declared it (ISO 3166-1 alpha-2, e.g. "US"), shown as a flag
 * and named for assistive technology. The flag is the code's two letters as Unicode regional
 * indicator symbols, which a platform with flag glyphs draws as the flag and one without (Windows)
 * draws as the two letters. Pure: nothing is looked up, and an absent or malformed code is no flag,
 * never a guess.
 */

/** Exactly what ISO 3166-1 alpha-2 looks like; the server refuses anything else. */
const ALPHA_2: RegExp = /^[A-Z]{2}$/;
/** REGIONAL INDICATOR SYMBOL LETTER A, minus 'A': a capital letter's offset onto its indicator. */
const INDICATOR_OFFSET: number = 0x1f1e6 - 'A'.charCodeAt(0);

/** The interface's language, as the rest of its copy is written in. */
const NAMES: Intl.DisplayNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

/** The flag for `code`: two regional indicator symbols. Null for no code or a malformed one. */
export function countryFlag(code: string | null): string | null {
  if (code === null || !ALPHA_2.test(code)) return null;
  return String.fromCodePoint(...[...code].map((c: string): number => c.charCodeAt(0) + INDICATOR_OFFSET));
}

/** The country's name ("United States"); null for no code, a malformed one, or one no country has. */
export function countryName(code: string | null): string | null {
  if (code === null || !ALPHA_2.test(code)) return null;
  return NAMES.of(code) ?? null;
}
