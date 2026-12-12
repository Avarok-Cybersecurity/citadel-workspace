/**
 * `[title="…"]` and `[aria-label="…"]` in a spec: copy, addressed through an attribute. The copy gate
 * (check-specs-search-for-real-copy.mjs) read neither, and that is the form that went stale three times
 * in one run (CI 48907270061): `[title="Workspace Administrator"]` after the sentence-case pass made it
 * "Workspace administrator", and the composer's `button[title="Text"|"Markdown"|"Live Doc"]` after
 * the formats moved into its "+" menu.
 *
 * `=` needs the value as a WHOLE string literal in the app (`"X"`, `'X'` or `` `X` ``): a substring is
 * not enough, because "Workspace Administrator" survived inside a sentence ("You will become the
 * Workspace Administrator") after the title lost it. `^=` needs a literal that starts with it, `$=` one
 * that ends with it, `*=` the text anywhere. A selector with the `i` flag is read case-blind.
 *
 * What this cannot see: WHICH attribute the app puts the literal on. `label: 'Live Doc'` in a menu's
 * table satisfies `[title="Live Doc"]` although no element has that title. It catches words the app
 * no longer has, not words moved to another attribute.
 */
const ATTRIBUTE = /\[(title|aria-label)\s*([\^$*]?)=\s*(["'])([^"'\]]{2,80})\3\s*(i?)\s*\]/g;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Each attribute selector in `source`, as `{ attribute, operator, value, caseBlind }`. */
export function attributeSelectors(source) {
  return [...source.matchAll(ATTRIBUTE)].map((m) => ({ attribute: m[1], operator: m[2], value: m[4], caseBlind: m[5] === 'i' }));
}

/** Whether the app's text holds the literal a selector needs. */
export function appHasAttributeCopy(appText, { operator, value, caseBlind }) {
  const v = escape(value);
  const pattern = { '': `["'\`]${v}["'\`]`, '^': `["'\`]${v}`, $: `${v}["'\`]`, '*': v }[operator];
  return new RegExp(pattern, caseBlind ? 'i' : '').test(appText);
}
