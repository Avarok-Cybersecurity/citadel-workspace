/**
 * Where a desktop's icons stand. The document holds wishes (`IconPlace`); what is shown is worked
 * out here from them, the icons there are and the room there is, and never written back. So a
 * desktop made smaller brings its icons in, and made larger again has them where they were.
 *
 * - A wish that is inside the grid and free is honoured; the icon placed last goes first.
 * - Any other goes to the free place nearest the one it wanted.
 * - An icon nobody placed takes the first free place: down the columns, or along the rows of a phone.
 *
 * Pure arithmetic: pointer and key events are the shell's (components/desktop).
 */
import type { Area, Cell, IconPlace } from './window-types';

/** The grid of one desktop, in its own CSS px. */
export interface Grid {
  readonly cols: number;
  readonly rows: number;
  /** Where the first place starts. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** There are more icons than fit: the desktop is scrolled to the rest. */
  readonly scrolls: boolean;
  /** Filled along its rows (a phone) instead of down its columns. */
  readonly across: boolean;
}
/** Every icon shown, and where. */
export type Layout = ReadonlyMap<string, Cell>;
export interface Spot { readonly x: number; readonly y: number }

const CELL_W: number = 96;
const CELL_H: number = 104;
const EDGE: number = 12;
const PHONE_COLS: number = 4;
const PHONE_EDGE: number = 8;
/** What a phone's foot takes of its desktop, at most. */
const PHONE_FOOT: number = 68;
/** The gap between one icon and the next. */
export const ICON_GAP: number = 8;

/** The grid a desktop of this size has. It always has a place for every icon: past the foot it goes on, and is scrolled to. */
export function gridFor(area: Area, phone: boolean, icons: number): Grid {
  const edge: number = phone ? PHONE_EDGE : EDGE;
  const cols: number = phone ? PHONE_COLS : Math.max(1, Math.floor((area.w - edge) / CELL_W));
  const fits: number = Math.max(1, Math.floor((area.h - edge - (phone ? PHONE_FOOT : 0)) / CELL_H));
  const rows: number = Math.max(fits, Math.ceil(icons / cols));
  return { cols, rows, scrolls: rows > fits, x: edge, y: edge, w: phone ? Math.floor((area.w - 2 * edge) / cols) : CELL_W, h: CELL_H, across: phone };
}

const id = (cell: Cell): string => `${cell.c},${cell.r}`;
const same = (a: Cell, b: Cell): boolean => a.c === b.c && a.r === b.r;
const within = (value: number, most: number): number => Math.max(0, Math.min(most, value));
const inside = (cell: Cell, grid: Grid): boolean => cell.c < grid.cols && cell.r < grid.rows;
const nth = (i: number, grid: Grid): Cell => (grid.across ? { c: i % grid.cols, r: Math.floor(i / grid.cols) } : { c: Math.floor(i / grid.rows), r: i % grid.rows });
const order = (cell: Cell, grid: Grid): number => (grid.across ? cell.r * grid.cols + cell.c : cell.c * grid.rows + cell.r);

export const cellAt = (at: Spot, grid: Grid): Cell => ({ c: within(Math.floor((at.x - grid.x) / grid.w), grid.cols - 1), r: within(Math.floor((at.y - grid.y) / grid.h), grid.rows - 1) });
/** The top left of a place, in the desktop's own px. */
export const spotOf = (cell: Cell, grid: Grid): Spot => ({ x: grid.x + cell.c * grid.w, y: grid.y + cell.r * grid.h });

/** The free place nearest `wish`; on a tie, one in its own row. `gridFor` leaves a place for every icon, so there is one. */
function nearestFree(wish: Cell, taken: ReadonlySet<string>, grid: Grid): Cell {
  let best: Cell = wish;
  let least: number = Infinity;
  for (let i: number = 0; i < grid.cols * grid.rows; i += 1) {
    const cell: Cell = nth(i, grid);
    const [dc, dr]: readonly [number, number] = [cell.c - wish.c, cell.r - wish.r];
    const far: number = dc * dc + dr * dr + Math.abs(dr) / 1000;
    if (far < least && !taken.has(id(cell))) { best = cell; least = far; }
  }
  return best;
}

export function laidOut(places: readonly IconPlace[], keys: readonly string[], grid: Grid): Layout {
  const there: ReadonlySet<string> = new Set(keys);
  const wished: IconPlace[] = places.filter((p: IconPlace): boolean => there.has(p.key));
  const cells: Map<string, Cell> = new Map();
  const taken: Set<string> = new Set();
  const put = (key: string, cell: Cell): void => { cells.set(key, cell); taken.add(id(cell)); };
  for (const p of wished) if (inside(p.cell, grid) && !taken.has(id(p.cell))) put(p.key, p.cell);
  for (const p of wished) if (!cells.has(p.key)) put(p.key, nearestFree({ c: within(p.cell.c, grid.cols - 1), r: within(p.cell.r, grid.rows - 1) }, taken, grid));
  let next: number = 0;
  for (const key of keys) {
    if (cells.has(key)) continue;
    while (taken.has(id(nth(next, grid)))) next += 1;
    put(key, nth(next, grid));
  }
  return cells;
}

/**
 * Where `keys` land when moved together by `by`: in the same shape, kept on the desktop, each on its
 * place or the free one nearest it. Empty when none of them would move.
 */
export function movedTo(layout: Layout, keys: readonly string[], by: Cell, grid: Grid): IconPlace[] {
  const held: IconPlace[] = keys.flatMap((key: string): IconPlace[] => { const cell: Cell | undefined = layout.get(key); return cell === undefined ? [] : [{ key, cell }]; });
  if (held.length === 0) return [];
  const span = (axis: 'c' | 'r', most: number): number => {
    const all: number[] = held.map((p: IconPlace): number => p.cell[axis]);
    return Math.max(-Math.min(...all), Math.min(most - Math.max(...all), by[axis]));
  };
  const step: Cell = { c: span('c', grid.cols - 1), r: span('r', grid.rows - 1) };
  const moving: ReadonlySet<string> = new Set(keys);
  const taken: Set<string> = new Set([...layout].flatMap(([key, cell]: [string, Cell]): string[] => (moving.has(key) ? [] : [id(cell)])));
  const landed: IconPlace[] = held.map((p: IconPlace): IconPlace => {
    const cell: Cell = nearestFree({ c: p.cell.c + step.c, r: p.cell.r + step.r }, taken, grid);
    taken.add(id(cell));
    return { key: p.key, cell };
  });
  return landed.every((p: IconPlace, i: number): boolean => same(p.cell, held[i].cell)) ? [] : landed;
}

/** `moved`, and with it the place of every icon nobody had placed, so none of those slips into the gap. */
export function pinned(places: readonly IconPlace[], layout: Layout, moved: readonly IconPlace[]): IconPlace[] {
  if (moved.length === 0) return [];
  const known: ReadonlySet<string> = new Set([...places, ...moved].map((p: IconPlace): string => p.key));
  return [...moved, ...[...layout].flatMap(([key, cell]: [string, Cell]): IconPlace[] => (known.has(key) ? [] : [{ key, cell }]))];
}

/** The icons in the order given, one after another with no gaps. */
export const sortedPlaces = (keys: readonly string[], grid: Grid): IconPlace[] => keys.map((key: string, i: number): IconPlace => ({ key, cell: nth(i, grid) }));
/** The icons in the order they stand in. */
export const inOrder = (layout: Layout, grid: Grid): string[] => [...layout].sort((a: [string, Cell], b: [string, Cell]): number => order(a[1], grid) - order(b[1], grid)).map(([key]: [string, Cell]): string => key);
/** The gaps between the icons closed, in the order they stand in. */
export const tidiedPlaces = (layout: Layout, grid: Grid): IconPlace[] => sortedPlaces(inOrder(layout, grid), grid);

/** Across counts three times as much as along: an arrow goes to what is ahead before what is aside. */
const ASIDE: number = 3;
/** The icon an arrow key goes to from `from`; `from` itself when there is none that way, the first with none to go from. */
export function nextIcon(layout: Layout, from: string | null, way: Cell): string | null {
  const start: Cell | undefined = from === null ? undefined : layout.get(from);
  if (start === undefined) return layout.keys().next().value ?? null;
  let best: string | null = from;
  let least: number = Infinity;
  for (const [key, cell] of layout) {
    const [dc, dr]: readonly [number, number] = [cell.c - start.c, cell.r - start.r];
    const along: number = dc * way.c + dr * way.r;
    const far: number = along + ASIDE * Math.abs(way.c === 0 ? dc : dr);
    if (along > 0 && far < least) { best = key; least = far; }
  }
  return best;
}

/** The icons the box between two corners touches, in the order of the layout. */
export function underBand(layout: Layout, a: Spot, b: Spot, grid: Grid): string[] {
  const [left, right, top, bottom]: readonly number[] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return [...layout].flatMap(([key, cell]: [string, Cell]): string[] => {
    const at: Spot = spotOf(cell, grid);
    return at.x < right && at.x + grid.w - ICON_GAP > left && at.y < bottom && at.y + grid.h - ICON_GAP > top ? [key] : [];
  });
}
