/** The name a person gives a new file: what is suggested, what is made of what they write, and what of it cannot be one. Pure. */
import { freeName } from '../desk-files';

/** Where a desktop's new files go: a folder beside what stands on it. */
export const documentsOf = (home: string): string => `${home}/Documents`;
const NAME_MOST: number = 120;

/** `name` as a file's, with the ending the app saves. */
export const fileNameOf = (name: string, extension: string): string => (name.toLowerCase().endsWith(`.${extension}`) ? name : `${name}.${extension}`);

/** What the field holds at first: the app's own words, or the next of them that is free. */
export const suggestedName = (name: string, extension: string, taken: ReadonlySet<string>): string =>
  freeName(fileNameOf(name === '' ? 'Untitled' : name, extension), taken).slice(0, -(extension.length + 1));

/** Why `name` cannot be a file's; null when it can. */
export function nameProblem(name: string): string | null {
  const plain: string = name.trim();
  if (plain === '') return 'Give it a name.';
  if (/[/\\]|\p{Cc}/u.test(plain)) return 'A name cannot have a slash in it.';
  if (/^\.+$/.test(plain)) return 'A name needs a letter or a number.';
  return plain.length > NAME_MOST ? `At most ${NAME_MOST} characters.` : null;
}
