/** What is said of the people in a window, to be read and to be heard. */
import type { WindowPerson } from './window-people';

const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const isBot = (p: WindowPerson): boolean => p.kind === 'bot';
/** "2 people and 1 bot". */
export function howMany(people: readonly WindowPerson[]): string {
  const bots: number = people.filter(isBot).length;
  const persons: number = people.length - bots;
  return [...(persons > 0 ? [some(persons, 'person', 'people')] : []), ...(bots > 0 ? [some(bots, 'bot', 'bots')] : [])].join(' and ');
}
const SPOKEN: number = 3;
/** "4 people and 1 bot in this window: Ada, Grace, Joan and 2 more". */
export function peopleWords(people: readonly WindowPerson[]): string {
  const names: string[] = people.slice(0, SPOKEN).map((p: WindowPerson): string => (isBot(p) ? `${p.name} (bot)` : p.name));
  if (people.length > SPOKEN) names.push(`${people.length - SPOKEN} more`);
  const last: string = names.length > 1 ? ` and ${names.pop() ?? ''}` : '';
  return `${howMany(people)} in this window: ${names.join(', ')}${last}`;
}

const NAMED: number = 8;
/** Every one of them by name, as far as a hint has room. */
export const hintLines = (people: readonly WindowPerson[]): readonly string[] => [...people.slice(0, NAMED).map((p: WindowPerson): string => `${p.name}, ${p.kind}`), ...(people.length > NAMED ? [`and ${people.length - NAMED} more`] : [])];

/** People coming and going one after another are one thing to hear about, once it is quiet for this long. */
export const SETTLES_MS: number = 3_000;
/** And never more often than this. */
export const APART_MS: number = 30_000;
/** When to say `next` aloud, from now; null when it is what was last said. `last` null: nothing was yet. */
export function sayAfter(next: string, last: { readonly text: string; readonly at: number } | null, now: number): number | null {
  if (next === (last?.text ?? '')) return null;
  return Math.max(SETTLES_MS, last === null ? 0 : last.at + APART_MS - now);
}
export const aloud = (people: readonly WindowPerson[]): string => (people.length === 0 ? '' : peopleWords(people));
