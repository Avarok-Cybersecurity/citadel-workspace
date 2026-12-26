/**
 * How the page asks writing assistants (Grammarly, LanguageTool) to stay out of a text box. A
 * request, not a lock: an extension with access to the site can read the page either way.
 *
 * Only attributes known to be read are here. Grammarly documents none; its published extension
 * (14.1356.0) refuses a field that has `data-gramm` or `data-gramm_editor` at all, whatever the
 * value, or `data-enable-grammarly="false"`. LanguageTool's developers name
 * `data-lt-active="false"` (forum.languagetool.org/t/3944), and its extension (11.5.0) reads it.
 */
export const WRITING_ASSISTANT_OPT_OUT: Readonly<Record<`data-${string}`, 'false'>> = {
  'data-gramm': 'false',
  'data-gramm_editor': 'false',
  'data-enable-grammarly': 'false',
  'data-lt-active': 'false',
};

/** Absent, not "true": the presence of `data-gramm` alone keeps Grammarly out. */
const NOTHING: Readonly<Record<`data-${string}`, 'false'>> = {};

/** What the browser fills these with is a secret, also while "Show password" has the type as text. */
const SECRET_FILLS: ReadonlySet<string> = new Set(['current-password', 'new-password', 'one-time-code']);

/** A secret with neither, such as a recovery word, spreads `WRITING_ASSISTANT_OPT_OUT` on its box itself. */
export function holdsSecret(type: string | undefined, autoComplete: string | undefined): boolean {
  return type === 'password' || (autoComplete !== undefined && SECRET_FILLS.has(autoComplete));
}

/** The attributes for one text box. A secret keeps the opt-out whatever the person allowed. */
export function writingAssistantOptOut({ allowed, secret }: { allowed: boolean; secret: boolean }): Readonly<Record<`data-${string}`, 'false'>> {
  return allowed && !secret ? NOTHING : WRITING_ASSISTANT_OPT_OUT;
}
