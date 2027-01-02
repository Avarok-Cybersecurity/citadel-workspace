/**
 * The list of the Task Manager: the desktop itself, every app that runs on this person's desktops,
 * and the ones they suspended. Each source of figures says what it knows of a row by its id; what
 * none of them says is not measured. Only this page's own apps are ever in it. Pure.
 */
import { COLUMN_IDS, type ColumnId, type PageId, pageOf, type SortBy } from './columns';
import { ALL_HERE, handedOut, hostFigures, type HostFigure, type Hosts } from './hosts';
import { is, NONE, numberOf, said, UNMEASURED, type Figure } from './figure';

export type Figures = Readonly<Record<ColumnId, Figure>>;
/** What was measured, by row: a column a source does not know is left out. */
export type Readings = ReadonlyMap<string, Partial<Figures>>;

export interface TaskRow {
  readonly id: string;
  readonly kind: 'desktop' | 'running' | 'suspended';
  readonly app: string;
  /** What is open in it; empty where the app's name says it all. */
  readonly open: string;
  /** The desktop it is on, where that is not the one on screen. */
  readonly elsewhere: string | null;
  /** The app's own line about what it holds; empty for none. */
  readonly holds: string;
  /** When it opened or was suspended, in wall-clock ms; null where that is not known. */
  readonly at: number | null;
  /** For how many seconds it has not answered; null for one that does. */
  readonly silent: number | null;
  /** Whether it can be suspended: a running app that is asked before it stops. */
  readonly suspends: boolean;
  /** What can be done with a suspended one; null for a row that runs. */
  readonly again: Again | null;
  readonly figures: Figures;
  /** Where its work is done. */
  readonly hosts: Hosts;
}

export type Again = 'resume' | 'save' | 'install';
/** Taken up again, or, where that cannot be, what can. */
export const AGAIN: Readonly<Record<Again, string>> = { resume: 'Resume', save: 'Save a copy', install: 'Install again' };

export interface Running { readonly key: string; readonly app: string; readonly open: string; readonly elsewhere: string | null; readonly openedAt: number | null; readonly suspends: boolean }
export interface SuspendedOne { readonly id: string; readonly app: string; readonly open: string; readonly holds: string; readonly at: number; /** The size of what it handed over, in bytes; null when it had nothing unsaved. */ readonly kept: number | null; readonly again: Again }

/** The id of the desktop's own row, and where its readings stand. */
export const DESKTOP_ROW: string = 'desktop';
export const suspendedRow = (id: string): string => `suspended:${id}`;

/** The columns of work, which are of the same source as where it is done. */
function workIn(hosts: Hosts): Pick<Figures, Exclude<HostFigure, 'host'>> { const { urun, udone, uwait, wsent, wrecv }: Readonly<Record<HostFigure, Figure>> = hostFigures(hosts); return { urun, udone, uwait, wsent, wrecv }; }
const all = (of: (column: ColumnId) => Figure): Figures => Object.fromEntries(COLUMN_IDS.map((c: ColumnId): [ColumnId, Figure] => [c, of(c)])) as Figures;

export interface Asked { readonly place: string; readonly running: readonly Running[]; readonly suspended: readonly SuspendedOne[]; readonly readings: Readings; /** For how many seconds each has not answered, by row; one that answers is left out. */ readonly silent: ReadonlyMap<string, number>; /** Where the work of each running app is done. */ readonly hosts: ReadonlyMap<string, Hosts> }
export function rowsOf({ place, running, suspended, readings, silent, hosts }: Asked): readonly TaskRow[] {
  const measured = (id: string, known: Partial<Figures>): Figures => { const read: Partial<Figures> = readings.get(id) ?? {}; return all((c: ColumnId): Figure => read[c] ?? known[c] ?? UNMEASURED); };
  return [
    { id: DESKTOP_ROW, kind: 'desktop', app: 'The desktop', open: place, elsewhere: null, holds: '', at: null, silent: null, suspends: false, again: null, hosts: ALL_HERE, figures: measured(DESKTOP_ROW, { kept: NONE, disk: NONE, opened: NONE, ...workIn(ALL_HERE) }) },
    ...running.map((r: Running): TaskRow => {
      const where: Hosts = hosts.get(r.key) ?? { kind: 'waiting' };
      return {
      id: r.key, kind: 'running', app: r.app, open: r.open, elsewhere: r.elsewhere, holds: '', at: r.openedAt, silent: silent.get(r.key) ?? null, suspends: r.suspends, again: null,
        hosts: where, figures: measured(r.key, { kept: NONE, opened: r.openedAt === null ? UNMEASURED : is(r.openedAt), ...workIn(where) }),
      };
    }),
    ...suspended.map((s: SuspendedOne): TaskRow => {
      const id: string = suspendedRow(s.id);
      const read: Partial<Figures> = readings.get(id) ?? {};
      return { id, kind: 'suspended', app: s.app, open: s.open, elsewhere: null, holds: s.holds, at: s.at, silent: null, suspends: false, again: s.again, hosts: { kind: 'none' }, figures: all((c: ColumnId): Figure => read[c] ?? (c === 'mem' ? said('Freed') : c === 'kept' ? (s.kept === null ? NONE : is(s.kept)) : c === 'opened' ? is(s.at) : NONE)) };
    }),
  ];
}

export type Filter = 'all' | 'running' | 'suspended';
export interface Sort { readonly by: SortBy; readonly dir: 1 | -1 }
export const sortFor = (page: PageId, chosen: Sort | null): Sort => chosen ?? { by: pageOf(page).main, dir: -1 };

/** What an order goes by; of where the work is done, the share of other computers. */
const sortFigure = (row: TaskRow, by: ColumnId | 'host'): Figure => (by === 'host' ? hostFigures(row.hosts).host : row.figures[by]);
const inFilter = (row: TaskRow, filter: Filter): boolean => filter === 'all' || (filter === 'suspended') === (row.kind === 'suspended');
export const counted = (rows: readonly TaskRow[]): Readonly<Record<Filter, number>> => ({ all: rows.length, running: rows.filter((r: TaskRow): boolean => inFilter(r, 'running')).length, suspended: rows.filter((r: TaskRow): boolean => inFilter(r, 'suspended')).length });

export const rowWords = (n: number): string => `${n} ${n === 1 ? 'row' : 'rows'}`;

export interface Empty { readonly head: string; readonly text: string }
/** What a list with nothing in it says. */
export function emptyOf(page: PageId, find: string): Empty {
  const asked: string = find.trim();
  if (asked !== '') return { head: `Nothing matches “${asked}”`, text: 'Only your own apps are searched.' };
  return page === 'work' ? { head: 'No app has sent work out', text: 'Apps that send units of work to other computers appear here.' } : { head: 'Nothing here', text: 'No app is suspended.' };
}

const KINDS: Readonly<Record<TaskRow['kind'], number>> = { desktop: 0, running: 1, suspended: 2 };
/** The rows asked for, in order, on the Work page only the apps that hand work out: the desktop first and the suspended last whatever the order, and a figure that is not known after every one that is. */
export function listed(rows: readonly TaskRow[], { page, filter, find, sort }: { readonly page: PageId; readonly filter: Filter; readonly find: string; readonly sort: Sort }): readonly TaskRow[] {
  const words: string = find.trim().toLowerCase();
  const { by, dir }: Sort = sort;
  const order = (a: TaskRow, b: TaskRow): number => {
    if (by === 'app') return dir * (a.app.localeCompare(b.app) || a.open.localeCompare(b.open));
    const [x, y]: readonly (number | null)[] = [numberOf(sortFigure(a, by)), numberOf(sortFigure(b, by))];
    return x === null || y === null ? Number(x === null) - Number(y === null) : dir * (x - y);
  };
  return rows.filter((r: TaskRow): boolean => inFilter(r, filter) && (page !== 'work' || handedOut(r.hosts)) && `${r.app} ${r.open}`.toLowerCase().includes(words))
    .sort((a: TaskRow, b: TaskRow): number => KINDS[a.kind] - KINDS[b.kind] || order(a, b));
}
