/** The Task Manager's pages and columns: what each is called, what it is written in, and which stand where there is room. Pure. */
import type { Unit } from './figure';

export type PageId = 'mem' | 'cpu' | 'disk' | 'net' | 'gpu' | 'work';
export type ColumnId = 'mem' | 'peak' | 'kept' | 'cpu' | 'cput' | 'up' | 'dn' | 'sent' | 'recv' | 'disk' | 'gpu' | 'urun' | 'udone' | 'uwait' | 'wsent' | 'wrecv' | 'opened';
/** What a list can be put in order by. */
export type SortBy = ColumnId | 'app' | 'host';

export interface Column { readonly label: string; readonly width: number; readonly unit: Unit }
export const COLUMNS: Readonly<Record<ColumnId, Column>> = {
  mem: { label: 'Memory', width: 104, unit: 'bytes' }, peak: { label: 'Peak', width: 104, unit: 'bytes' }, kept: { label: 'Kept on disk', width: 100, unit: 'bytes' },
  cpu: { label: 'CPU, one core', width: 116, unit: 'percent' }, cput: { label: 'CPU time', width: 100, unit: 'time' },
  up: { label: 'Sent / s', width: 100, unit: 'rate' }, dn: { label: 'Received / s', width: 104, unit: 'rate' }, sent: { label: 'Sent', width: 100, unit: 'bytes' }, recv: { label: 'Received', width: 100, unit: 'bytes' },
  disk: { label: 'Stored', width: 100, unit: 'bytes' }, gpu: { label: 'GPU', width: 112, unit: 'percent' },
  urun: { label: 'Running', width: 92, unit: 'count' }, udone: { label: 'Done', width: 68, unit: 'count' }, uwait: { label: 'Waiting', width: 82, unit: 'count' }, wsent: { label: 'Work sent', width: 100, unit: 'bytes' }, wrecv: { label: 'Work received', width: 116, unit: 'bytes' },
  opened: { label: 'Opened', width: 100, unit: 'clock' },
};
export const COLUMN_IDS: readonly ColumnId[] = Object.keys(COLUMNS) as ColumnId[];

export interface Page { readonly id: PageId; readonly label: string; /** What its list is in order of until a person says otherwise. */ readonly main: ColumnId; readonly columns: readonly ColumnId[]; /** More of them, where there is a lot of room. */ readonly wide: readonly ColumnId[] }
export const PAGES: readonly Page[] = [
  { id: 'mem', label: 'Memory', main: 'mem', columns: ['mem', 'peak', 'kept', 'cpu'], wide: ['cput', 'disk', 'up', 'dn', 'opened'] },
  { id: 'cpu', label: 'CPU', main: 'cpu', columns: ['cpu', 'cput', 'mem'], wide: ['peak', 'up', 'dn', 'disk', 'opened'] },
  { id: 'disk', label: 'Disk', main: 'disk', columns: ['disk', 'kept', 'mem'], wide: ['cpu', 'sent', 'recv', 'opened'] },
  { id: 'net', label: 'Network', main: 'up', columns: ['up', 'dn', 'sent', 'recv'], wide: ['mem', 'cpu', 'opened'] },
  { id: 'gpu', label: 'GPU', main: 'gpu', columns: ['gpu', 'cpu', 'mem'], wide: ['cput', 'opened'] },
  { id: 'work', label: 'Work', main: 'urun', columns: ['urun', 'udone', 'uwait', 'wsent', 'wrecv'], wide: ['cpu', 'cput', 'mem', 'opened'] },
];
export const pageOf = (id: PageId): Page => PAGES.find((p: Page): boolean => p.id === id) as Page;

/** What a person chose over the page's own: shown, or not. */
export type Chosen = ReadonlyMap<ColumnId, boolean>;

export type Room = 'phone' | 'narrow' | 'middle' | 'wide';
const NARROW_UNDER: number = 640;
const WIDE_FROM: number = 1600;
export const roomOf = (width: number, phone: boolean): Room => (phone ? 'phone' : width < NARROW_UNDER ? 'narrow' : width < WIDE_FROM ? 'middle' : 'wide');

/** Under this a large icon stands over its words: beside it there is no room for the longest of them. */
const STACKED_UNDER: number = 1000;
export const stacks = (width: number, phone: boolean): boolean => phone || width < STACKED_UNDER;

export const DETAILS_W: number = 300;
const NAME_W: number = 190;
const EDGE_W: number = 10;
const NARROW_W: number = 112;
/** Where the work is done, the last column of every page: a bar and its words, a bar, a short bar. */
const HOST_W: Readonly<Record<'words' | 'bar' | 'short', number>> = { words: 262, bar: 128, short: 64 };

export interface Laid {
  readonly ids: readonly ColumnId[];
  /** Asked for, and no room for it. */
  readonly hidden: readonly ColumnId[];
  /** Whether there is room for words beside the bar of where its work is done. */
  readonly hostWords: boolean;
  /** As `grid-template-columns`. */
  readonly template: string;
}
/** The columns that stand in a window `width` wide, in the page's order, the last ones asked for going first when there is no room. */
export function laidOut({ page, chosen, room, width, details }: { readonly page: PageId; readonly chosen: Chosen; readonly room: Room; readonly width: number; readonly details: boolean }): Laid {
  const { columns, wide }: Page = pageOf(page);
  const own: readonly ColumnId[] = room === 'wide' ? [...columns, ...wide] : columns;
  const asked: readonly ColumnId[] = [...own.filter((c: ColumnId): boolean => chosen.get(c) !== false), ...COLUMN_IDS.filter((c: ColumnId): boolean => chosen.get(c) === true && !own.includes(c))];
  const tight: boolean = room === 'phone' || room === 'narrow';
  const widthOf = (c: ColumnId): number => (tight ? NARROW_W : COLUMNS[c].width);
  const hostWords: boolean = !tight && !details;
  const host: number = HOST_W[tight ? 'short' : hostWords ? 'words' : 'bar'];
  let left: number = tight ? NARROW_W : width - (details ? DETAILS_W : 0) - NAME_W - EDGE_W - host;
  const ids: ColumnId[] = [];
  for (const id of asked) { left -= widthOf(id); if (left < 0) break; ids.push(id); }
  return { ids, hostWords, hidden: asked.slice(ids.length), template: [`minmax(${tight ? 0 : NAME_W}px, 1fr)`, ...ids.map((c: ColumnId): string => `${widthOf(c)}px`), `${host}px`].join(' ') };
}
