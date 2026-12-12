/**
 * A level's name set into a sentence. The name itself is the live schema's (`getEntityMetadata`):
 * "Space", or whatever an administrator chose. Nothing here knows what any level is called.
 */

/** "Space" -> "space", "Meeting Place" -> "meeting place"; "HR Desk" keeps its initials: "HR desk". */
export function midSentence(label: string): string {
  return label.split(' ').map((word: string): string => (/\p{Lu}/u.test(word.slice(1)) ? word : word.toLowerCase())).join(' ');
}

/** Read out letter by letter, these initials start with a vowel: "an HR desk". */
const VOWEL_SOUND: RegExp = /^(?:[AEFHILMNORSX](?=\p{Lu}|\b)|hour|honou?r|[aio]|e(?!u)|u(?!ni|s[aeu]))/u;

/** "a space", "an area", "an HR desk", "a unit". `noun` is already as it reads mid-sentence. */
export function withArticle(noun: string): string {
  return `${VOWEL_SOUND.test(noun) ? 'an' : 'a'} ${noun}`;
}
