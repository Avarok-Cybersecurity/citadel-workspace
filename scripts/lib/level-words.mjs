/**
 * The words no person may read: "office", "room" and "node", as whole words. Pure.
 *
 * Everything below the workspace is a "space" (or whatever an admin named that level; those names
 * come from the live schema, never from source). The same three words stay all over the code as
 * identifiers, so a match must be a word of prose: `node_id`, `room-list`, `/office/x`, `Node.js`,
 * `nodeName` and `<office>` are not.
 */
const WORD = /(?<![\w\-./:#$@<\\])(office|room|node)s?(?![\w\-/<>(=]|['’]?\w*::|\.\w)/giu;

/** Each whole-word mention in `text`, as written. */
export function levelWordsIn(text) {
  return [...text.matchAll(WORD)].map((m) => m[0]);
}

/** Words on both sides of a blank: what tells a sentence from an identifier. */
export function isProse(text) {
  return /[\p{L}\d…][,.:;!?)"'’]*\s+[("'“]*[\p{L}\d…]/u.test(text.trim());
}
