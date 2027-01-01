/**
 * Where icons stand: a place someone gave one is a wish, honoured wherever there is room for it,
 * and nothing an icon does moves another. Pure rules on real state; nothing is stood in for.
 */
import { describe, expect, it } from 'vitest';
import { cellAt, gridFor, laidOut, movedTo, nextIcon, NO_SPANS, pinned, sortedPlaces, tidiedPlaces, underBand, type Grid, type Layout } from '../icon-grid';
import type { Cell, IconPlace } from '../window-types';

const at = (c: number, r: number): Cell => ({ c, r });
const places = (...all: [string, number, number][]): IconPlace[] => all.map(([key, c, r]: [string, number, number]): IconPlace => ({ key, cell: at(c, r) }));
const GRID: Grid = { ...gridFor({ w: 1200, h: 660 }, false, 0), cols: 12, rows: 6 };
const shown = (layout: Layout): Record<string, string> => Object.fromEntries([...layout].map(([key, cell]: [string, Cell]): [string, string] => [key, `${cell.c},${cell.r}`]));

describe('the icon grid', () => {
  it('fills columns from the top left with icons nobody placed, round those somebody did', () => {
    expect(shown(laidOut(places(['b', 0, 1]), ['a', 'b', 'c'], GRID))).toEqual({ a: '0,0', b: '0,1', c: '0,2' });
  });

  it('fills rows on a phone, four across', () => {
    const phone: Grid = gridFor({ w: 390, h: 700 }, true, 5);
    expect(phone.cols).toBe(4);
    expect(shown(laidOut([], ['a', 'b', 'c', 'd', 'e'], phone))).toEqual({ a: '0,0', b: '1,0', c: '2,0', d: '3,0', e: '0,1' });
  });

  it('brings an icon inside a smaller desktop and puts it back when there is room again', () => {
    const wish: IconPlace[] = places(['a', 11, 5], ['b', 10, 5]);
    const small: Grid = { ...GRID, cols: 4, rows: 3 };
    const inside: Layout = laidOut(wish, ['a', 'b'], small);
    expect(shown(inside)).toEqual({ a: '3,2', b: '2,2' });
    expect(shown(laidOut(wish, ['a', 'b'], GRID))).toEqual({ a: '11,5', b: '10,5' });
  });

  it('never puts two icons in one place, and keeps the place of one that is away for now', () => {
    const wish: IconPlace[] = places(['late', 2, 2], ['early', 2, 2], ['away', 3, 3]);
    const layout: Layout = laidOut(wish, ['early', 'late'], GRID);
    expect(shown(layout).late).toBe('2,2');
    expect(new Set(Object.values(shown(layout))).size).toBe(2);
    expect(shown(laidOut(wish, ['early', 'late', 'away'], GRID)).away).toBe('3,3');
  });

  it('has room for every icon however small the desktop is: it grows downwards', () => {
    const tiny: Grid = gridFor({ w: 220, h: 230 }, false, 9);
    expect(new Set(Object.values(shown(laidOut([], [...'abcdefghi'], tiny)))).size).toBe(9);
    expect(tiny.rows * tiny.cols).toBeGreaterThanOrEqual(9);
  });

  it('moves several together, keeps them on the desktop, and lets none land on one that stayed', () => {
    const layout: Layout = laidOut(places(['a', 0, 0], ['b', 0, 1], ['c', 1, 1]), ['a', 'b', 'c'], GRID);
    expect(movedTo(layout, ['a', 'b'], at(2, 1), GRID)).toEqual(places(['a', 2, 1], ['b', 2, 2]));
    const apart: Layout = laidOut(places(['b', 0, 1], ['c', 3, 1]), ['b', 'c'], GRID);
    expect(movedTo(apart, ['b'], at(3, 0), GRID)).toEqual(places(['b', 2, 1]));
    expect(movedTo(layout, ['a', 'b'], at(-3, -3), GRID)).toEqual([]);
    expect(movedTo(layout, ['a', 'b'], at(-3, 9), GRID)).toEqual(places(['a', 0, 4], ['b', 0, 5]));
  });

  it('pins the icons nobody had placed when one moves, so the rest stay where they were', () => {
    const keys: string[] = ['a', 'b', 'c'];
    const layout: Layout = laidOut([], keys, GRID);
    const next: IconPlace[] = pinned([], layout, movedTo(layout, ['a'], at(4, 0), GRID));
    expect(shown(laidOut(next, keys, GRID))).toEqual({ a: '4,0', b: '0,1', c: '0,2' });
  });

  it('tidies away the gaps in the order they are read, and sorts in the order it is given', () => {
    const layout: Layout = laidOut(places(['a', 5, 0], ['b', 0, 3], ['c', 2, 2]), ['a', 'b', 'c'], GRID);
    expect(shown(laidOut(tidiedPlaces(layout, GRID, NO_SPANS), ['a', 'b', 'c'], GRID))).toEqual({ b: '0,0', c: '0,1', a: '0,2' });
    expect(sortedPlaces(['c', 'a', 'b'], layout, GRID, NO_SPANS)).toEqual(places(['c', 0, 0], ['a', 0, 1], ['b', 0, 2]));
  });

  it('steps to the nearest icon in a direction, and stays when there is none', () => {
    const layout: Layout = laidOut(places(['a', 0, 0], ['b', 3, 0], ['c', 1, 2]), ['a', 'b', 'c'], GRID);
    expect(nextIcon(layout, 'a', { c: 1, r: 0 })).toBe('b');
    expect(nextIcon(layout, 'a', { c: 0, r: 1 })).toBe('c');
    expect(nextIcon(layout, 'a', { c: -1, r: 0 })).toBe('a');
    expect(nextIcon(layout, null, { c: 1, r: 0 })).toBe('a');
  });

  it('takes the icons a rubber band touches, from whichever corner it was drawn', () => {
    const layout: Layout = laidOut([], ['a', 'b', 'c'], GRID);
    expect(underBand(layout, { x: 40, y: 150 }, { x: 5, y: 5 }, GRID)).toEqual(['a', 'b']);
    expect(underBand(layout, { x: 600, y: 5 }, { x: 900, y: 300 }, GRID)).toEqual([]);
  });

  it('says which place a point is in, inside the grid', () => {
    expect(cellAt({ x: GRID.x + GRID.w * 2 + 5, y: GRID.y + 5 }, GRID)).toEqual(at(2, 0));
    expect(cellAt({ x: 99_999, y: -4 }, GRID)).toEqual(at(11, 0));
  });
});
