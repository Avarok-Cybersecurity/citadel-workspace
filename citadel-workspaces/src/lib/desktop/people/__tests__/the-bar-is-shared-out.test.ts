/** How a window's bar is shared between its name, its tools and the faces, and what is said of them aloud. */
import { describe, expect, it } from 'vitest';
import { barRoom } from '../bar-room';
import type { WindowPerson } from '../window-people';
import { aloud, APART_MS, hintLines, peopleWords, sayAfter, SETTLES_MS } from '../words';

describe('the bar', () => {
  const at = (tools: boolean, people: number) => (widthPx: number): string => { const { faces, rest } = barRoom({ widthPx, tools, people }); return `${faces}+${rest}`; };
  it('shows up to three faces and the number of the rest', () => {
    expect([1, 3, 4, 12, 40].map((n: number): string => at(false, n)(800))).toEqual(['1+0', '3+0', '3+1', '3+9', '3+37']);
  });
  it('gives way as it narrows, sooner when an app has tools in it, and never lets them go altogether', () => {
    expect([1200, 800, 480, 360, 320, 319, 240, 239].map(at(false, 12))).toEqual(['3+9', '3+9', '3+9', '3+9', '3+9', '1+11', '1+11', '0+12']);
    expect([1200, 721, 720, 480, 400, 399, 360].map(at(true, 12))).toEqual(['3+9', '3+9', '1+11', '1+11', '1+11', '0+12', '0+12']);
  });
});

const who = (name: string, kind: WindowPerson['kind'] = 'person'): WindowPerson => ({ cid: 1n, username: name, name, kind, since: 0 });
describe('the words', () => {
  it('count and name them, and say which is a bot', () => {
    expect(peopleWords([who('Ada')])).toBe('1 person in this window: Ada');
    expect(peopleWords([who('Rota', 'bot')])).toBe('1 bot in this window: Rota (bot)');
    expect(peopleWords([who('Ada'), who('Bo'), who('Rota', 'bot')])).toBe('2 people and 1 bot in this window: Ada, Bo and Rota (bot)');
    expect(peopleWords([who('Ada'), who('Bo'), who('Cy'), who('Di'), who('Rota', 'bot')])).toBe('4 people and 1 bot in this window: Ada, Bo, Cy and 2 more');
    expect(hintLines([who('Ada'), who('Rota', 'bot')])).toEqual(['Ada, person', 'Rota, bot']);
    expect(hintLines(Array.from({ length: 40 }, () => who('Ada'))).at(-1)).toBe('and 32 more');
  });
  it('are said once it is quiet, not more than twice a minute, and not again when nothing changed', () => {
    expect(sayAfter('a', null, 100)).toBe(SETTLES_MS);
    expect(sayAfter('b', { text: 'a', at: 0 }, 5_000)).toBe(APART_MS - 5_000);
    expect(sayAfter('b', { text: 'a', at: 0 }, 90_000)).toBe(SETTLES_MS);
    expect(sayAfter('a', { text: 'a', at: 0 }, 90_000)).toBeNull();
    expect(sayAfter(aloud([]), null, 0)).toBeNull();
  });
});
