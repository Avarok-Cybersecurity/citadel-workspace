/** What stands on a desktop, counted: enough to say whether it would be missed, and to say so. Pure. */
import { cardsOf } from './desk-cards';
import type { DeskMemory } from './desk-memory';
import type { DeskState } from './window-types';

export const thingsOn = (desk: DeskState): number => desk.windows.length + cardsOf(desk).length;

/** Nothing on it that anyone put there: no window, card, file or background. */
export const isBare = ({ desk, home }: DeskMemory): boolean => thingsOn(desk) === 0 && home === null && desk.background === null;

const counted = (n: number, what: string): string[] => (n === 0 ? [] : [`${n} ${what}${n === 1 ? '' : 's'}`]);
/** "2 windows and 1 widget"; empty with neither. */
export const thingsWords = (desk: DeskState): string => [...counted(desk.windows.length, 'window'), ...counted(cardsOf(desk).length, 'widget')].join(' and ');
/** What a desktop that is put away keeps, as a sentence; empty with nothing on it. */
export function savedWords(desk: DeskState): string {
  if (thingsOn(desk) === 0) return '';
  const words: string = desk.windows.length < 2 && cardsOf(desk).length < 2 ? thingsWords(desk).replaceAll('1 ', '') : thingsWords(desk);
  return `Its ${words} ${thingsOn(desk) === 1 ? 'is' : 'are'} saved.`;
}
