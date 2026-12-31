/**
 * A file shown as a card in place of its icon: it keeps its corner both ways, icons make room for it
 * and come back, it goes with its file's name, and it is there again after a reload. The real
 * reducer, grid and codec; nothing is stood in for.
 */
import { describe, expect, it } from 'vitest';
import { cardFor, cardsOf, keptAt, pathElsewhere, type DeskCard } from '../desk-cards';
import { keptDeskRecord, readDeskRecord } from '../desk-codec';
import { EMPTY_RECORD, withMemory, withOpened } from '../desk-memory';
import { gridFor, gridWith, laidOut, movedTo, tidiedPlaces, type Grid, type Layout, type Spans } from '../icon-grid';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, type Cell, type DeskAction, type DeskState, type IconPlace } from '../window-types';

const AREA: { w: number; h: number } = { w: 1200, h: 660 };
const APP: string = 'net.example.write';
const does = (...actions: DeskAction[]): DeskState => actions.reduce((s: DeskState, a: DeskAction): DeskState => deskReducer(s, a, AREA), EMPTY_DESK);
const at = (key: string, c: number, r: number): IconPlace => ({ key, cell: { c, r } });
const spans = (s: DeskState): Spans => new Map(cardsOf(s).map((c: DeskCard) => [c.key, c.size]));
const shown = (s: DeskState, keys: string[], phone: boolean = false): { grid: Grid; cells: Record<string, string> } => {
  const grid: Grid = gridWith(phone ? { w: 390, h: 700 } : AREA, phone, s.icons, keys, spans(s));
  const layout: Layout = laidOut(s.icons, keys, grid, spans(s));
  return { grid, cells: Object.fromEntries([...layout].map(([k, c]: [string, Cell]): [string, string] => [k, `${c.c},${c.r}`])) };
};

const PLACES: DeskAction = { kind: 'place-icons', places: [at('file:a.txt', 2, 1), at('x', 3, 1), at('y', 4, 2), at('z', 6, 1)] };
const KEYS: string[] = ['file:a.txt', 'x', 'y', 'z'];

describe('a file as a card', () => {
  it('keeps its corner, and the icons under it make room and come back', () => {
    const card: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP });
    const { cells } = shown(card, KEYS);
    expect([cells['file:a.txt'], cells.z]).toEqual(['2,1', '6,1']);
    for (const key of ['x', 'y']) {
      const [c, r]: number[] = cells[key].split(',').map(Number);
      expect(c >= 2 && c < 5 && r >= 1 && r < 3, key).toBe(false);
    }
    expect(shown(deskReducer(card, { kind: 'uncard', key: 'file:a.txt' }, AREA), KEYS).cells).toEqual(shown(does(PLACES), KEYS).cells);
  });

  it('is kept whole on the desktop, and stands as wide as a phone', () => {
    const s: DeskState = does({ kind: 'place-icons', places: [at('file:a.txt', 11, 5)] }, { kind: 'card', key: 'file:a.txt', appId: APP });
    const { grid, cells } = shown(s, KEYS);
    expect(cells['file:a.txt']).toBe(`${grid.cols - 3},${grid.rows - 2}`);
    expect(shown(s, KEYS, true).cells['file:a.txt']).toMatch(/^0,/);
  });

  it('has a place, and so has everything else, however many there are', () => {
    const keys: string[] = Array.from({ length: 20 }, (_: unknown, i: number): string => `k${i}`);
    const s: DeskState = does(...keys.slice(0, 5).map((key: string): DeskAction => ({ kind: 'card', key, appId: APP })));
    for (const phone of [false, true]) {
      const { grid, cells } = shown(s, keys, phone);
      const all: string[] = keys.flatMap((key: string, i: number): string[] => {
        const [c, r]: number[] = cells[key].split(',').map(Number);
        const [w, h]: number[] = i < 5 ? [phone ? 4 : 3, 2] : [1, 1];
        return Array.from({ length: w * h }, (_: unknown, n: number): string => `${c + (n % w)},${r + Math.floor(n / w)}`);
      });
      expect(new Set(all).size).toBe(all.length);
      expect(all.every((cell: string): boolean => Number(cell.split(',')[0]) < grid.cols && Number(cell.split(',')[1]) < grid.rows)).toBe(true);
    }
    expect(gridWith(AREA, false, [], keys, new Map())).toEqual(gridFor(AREA, false, keys.length));
  });

  it('is moved whole, and no further than the edge', () => {
    const s: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP });
    const { grid } = shown(s, KEYS);
    const layout: Layout = laidOut(s.icons, KEYS, grid, spans(s));
    expect(movedTo(layout, ['file:a.txt'], { c: 2, r: 0 }, grid, spans(s))).toEqual([at('file:a.txt', 4, 1)]);
    expect(movedTo(layout, ['file:a.txt'], { c: 90, r: 90 }, grid, spans(s))).toEqual([at('file:a.txt', grid.cols - 3, grid.rows - 2)]);
    const [icon]: IconPlace[] = movedTo(layout, ['z'], { c: -3, r: 0 }, grid, spans(s));
    expect(icon.cell.c >= 2 && icon.cell.c < 5 && icon.cell.r >= 1 && icon.cell.r < 3).toBe(false);
  });

  it('stays where it is when the icons are tidied, and they close up round it', () => {
    const s: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP }, { kind: 'place-icons', places: [at('file:a.txt', 0, 0)] });
    const { grid } = shown(s, KEYS);
    const layout: Layout = laidOut(s.icons, KEYS, grid, spans(s));
    expect(tidiedPlaces(layout, grid, spans(s))).toEqual([at('x', 0, 2), at('y', 0, 3), at('z', 0, 4)]);
  });

  it('is sized by whole places, within what a card can be', () => {
    const s: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP }, { kind: 'size-card', key: 'file:a.txt', size: { c: 4.4, r: 0 } });
    expect(cardFor(s, 'file:a.txt')?.size).toEqual({ c: 4, r: 2 });
  });

  it('goes with its file, and so does a window on it, when it gets another name', () => {
    const home: string = '/Desktop/Work';
    const before: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP }, { kind: 'open', app: { kind: 'app', appId: APP, file: `${home}/a.txt` }, reuse: true });
    // The desktop hears of the name first, and of the file a moment later.
    const between: DeskState = deskReducer(before, { kind: 'rename-icon', from: 'file:a.txt', to: 'file:b.txt' }, AREA);
    expect(shown(between, KEYS).cells['file:a.txt']).toBe('2,1');
    const after: DeskState = deskReducer(between, { kind: 'file-moved', from: `${home}/a.txt`, to: `${home}/b.txt`, home }, AREA);
    expect(after.windows[0].app).toMatchObject({ file: `${home}/b.txt` });
    expect(shown(after, ['file:b.txt', 'x', 'y', 'z']).cells['file:b.txt']).toBe('2,1');
    expect(cardFor(after, 'file:b.txt')?.id).toBe(cardFor(before, 'file:a.txt')?.id);
  });

  it('can be of a file kept in another folder', () => {
    expect(keptAt('/Desktop/Work/a.txt', '/Desktop/Work')).toBe('file:a.txt');
    expect(pathElsewhere(keptAt('/Notes/a.txt', '/Desktop/Work'))).toBe('/Notes/a.txt');
    expect(pathElsewhere('file:a.txt')).toBeNull();
  });

  it('is there again after a reload, with the window and its file; a desktop from before has none', () => {
    const desk: DeskState = does(PLACES, { kind: 'card', key: 'file:a.txt', appId: APP }, { kind: 'open', app: { kind: 'app', appId: APP, file: '/n/a.txt' }, reuse: true });
    const kept: unknown = structuredClone(keptDeskRecord(withMemory(EMPTY_RECORD, 'n', { desk, recents: withOpened([], desk.windows[0].app, 1), folder: null, home: null }, 1)));
    const read: ReturnType<typeof readDeskRecord>['nodes'][number]['memory'] = readDeskRecord(kept).nodes[0].memory;
    expect(read.desk).toEqual(desk);
    // An app is remembered as opened, not the file it was on: that is a recent file's to say.
    expect(read.recents[0].app).toEqual({ kind: 'app', appId: APP });
    const old: unknown = structuredClone(keptDeskRecord(withMemory(EMPTY_RECORD, 'n', { desk: EMPTY_DESK, recents: [], folder: null, home: null }, 1)));
    expect(readDeskRecord(old).nodes[0].memory.desk).toEqual(EMPTY_DESK);
  });
});
