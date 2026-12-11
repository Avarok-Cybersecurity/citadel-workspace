/**
 * Secrets and content out of a bug report's text, before the person even previews it
 * (RECOVERY-DESIGN.md §3.3). Pure. Structured values are redacted by field name first
 * (redact-secrets.ts, where they are logged); this works on the strings that remain.
 *
 * This is an end-to-end encrypted product, so a report errs towards removing too much: a file's
 * name is content, a long run of letters may be a key, a long number may be an account's CID.
 * The control plane re-scans what arrives with the same shapes (deploy/tenant-worker/control/
 * bug-report-scan.mjs) and refuses a report that still carries one; a parity test holds the two
 * lists equal.
 */

/** One rule: the shape, as a regular expression source with flags `gu`, and what replaces it. */
export interface RedactionRule {
  readonly name: string;
  readonly source: string;
  readonly replace: string;
}

/**
 * Applied in this order. A URL first, so its query and fragment (where tokens and link keys
 * travel) go with it; then the shapes inside free text.
 */
export const REDACTION_RULES: readonly RedactionRule[] = [
  { name: 'url', source: String.raw`\b(?:https?|wss?):\/\/[^\s"'<>]+`, replace: '<url>' },
  { name: 'email', source: String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}`, replace: '<email>' },
  { name: 'file', source: String.raw`[^\s"'/\\<>]+\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|txt|md|rtf|csv|png|jpe?g|gif|webp|heic|svg|zip|tar|gz|mp3|mp4|mov|wav|key|pages|numbers|cdoc)\b`, replace: '<file>' },
  { name: 'token', source: String.raw`[A-Za-z0-9+/_=-]{24,}`, replace: '<redacted>' },
  { name: 'id', source: String.raw`\b\d{10,}\b`, replace: '<id>' },
  { name: 'phrase', source: String.raw`\b(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}\b`, replace: '<redacted>' },
];

/**
 * The note is prose, and twelve plain words in a row are ordinary prose: "the whole window went blank
 * ...". No recovery phrase holds any of these words (they are not on its word list), so a run with
 * one of them is a sentence, not a phrase. Everywhere else the stricter rule stands.
 */
export const NOTE_PHRASE_RULE: RedactionRule = { name: 'phrase', source: String.raw`\b(?:(?!(?:the|and|was|but|not|for|from|has|had|are|were|did)\b)[a-z]{3,8}\s+){11,}(?!(?:the|and|was|but|not|for|from|has|had|are|were|did)\b)[a-z]{3,8}\b`, replace: '<redacted>' };

type Compiled = readonly [RegExp, string][];
const compiled = (rules: readonly RedactionRule[]): Compiled => rules.map((rule: RedactionRule): [RegExp, string] => [new RegExp(rule.source, 'gu'), rule.replace]);
const COMPILED: Compiled = compiled(REDACTION_RULES);
const NOTE_COMPILED: Compiled = compiled([...REDACTION_RULES.filter((rule: RedactionRule): boolean => rule.name !== NOTE_PHRASE_RULE.name), NOTE_PHRASE_RULE]);

const redactedBy = (rules: Compiled, text: string): string =>
  rules.reduce((out: string, [pattern, replace]: [RegExp, string]): string => out.replace(pattern, replace), text);

export const redactText = (text: string): string => redactedBy(COMPILED, text);

/** What a person typed, redacted: see NOTE_PHRASE_RULE. */
export const redactNote = (text: string): string => redactedBy(NOTE_COMPILED, text);

/** A page path as a template: the first segment kept, the rest (ids, names) replaced. No query. */
export function routeTemplate(pathname: string): string {
  const [first, ...rest] = pathname.split('/').filter((segment: string): boolean => segment !== '');
  if (first === undefined) return '/';
  return `/${first}${rest.map((): string => '/:id').join('')}`;
}
