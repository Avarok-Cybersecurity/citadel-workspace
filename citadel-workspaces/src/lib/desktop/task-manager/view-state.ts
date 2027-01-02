/** What the Task Manager shows just now, every change a person makes to it, and the keys that make one. Pure. */
import { PAGES, type Chosen, type ColumnId, type Page, type PageId, type SortBy } from './columns';
import { othersOf } from './hosts';
import { sortFor, type Filter, type Sort, type TaskRow } from './rows';

/** Seconds between two readings; null while they are paused. */
export type Pace = 1 | 5 | null;
export interface ViewState {
  readonly page: PageId;
  readonly filter: Filter;
  readonly find: string;
  /** null: the page's own. */
  readonly sort: Sort | null;
  readonly chosen: Chosen;
  readonly selected: string | null;
  /** The row whose details are open. */
  readonly details: string | null;
  /** The row under which the computers that work for it are listed. */
  readonly opened: string | null;
  /** The suspended row a person is asked about before it is thrown away. */
  readonly asking: string | null;
  readonly columnsOpen: boolean;
  readonly pace: Pace;
}
export const FIRST_VIEW: ViewState = { page: 'mem', filter: 'all', find: '', sort: null, chosen: new Map(), selected: null, details: null, opened: null, asking: null, columnsOpen: false, pace: 1 };

export type ViewDo =
  | { readonly kind: 'page'; readonly to: PageId }
  | { readonly kind: 'filter'; readonly to: Filter }
  | { readonly kind: 'find'; readonly text: string }
  | { readonly kind: 'sort'; readonly by: SortBy }
  | { readonly kind: 'column'; readonly id: ColumnId; readonly on: boolean }
  | { readonly kind: 'columns'; readonly open: boolean }
  | { readonly kind: 'select'; readonly id: string }
  | { readonly kind: 'details'; readonly id: string | null }
  | { readonly kind: 'hosts'; readonly id: string | null }
  | { readonly kind: 'ask'; readonly id: string | null }
  | { readonly kind: 'pace'; readonly to: Pace };

export function viewReducer(s: ViewState, d: ViewDo): ViewState {
  switch (d.kind) {
    case 'page': return { ...s, page: d.to, sort: null, opened: null, columnsOpen: false };
    case 'filter': return { ...s, filter: d.to };
    case 'find': return { ...s, find: d.text };
    case 'sort': { const now: Sort = sortFor(s.page, s.sort); return { ...s, sort: { by: d.by, dir: now.by === d.by ? (now.dir === 1 ? -1 : 1) : d.by === 'app' ? 1 : -1 } }; }
    case 'column': return { ...s, chosen: new Map([...s.chosen, [d.id, d.on]]) };
    case 'columns': return { ...s, columnsOpen: d.open };
    case 'select': return { ...s, selected: d.id, columnsOpen: false };
    case 'details': return { ...s, details: d.id, selected: d.id ?? s.selected };
    case 'hosts': return { ...s, opened: d.id, selected: d.id ?? s.selected };
    case 'ask': return { ...s, asking: d.id, selected: d.id ?? s.selected };
    case 'pace': return { ...s, pace: d.to };
  }
}

/** The state over the rows there are now: what was chosen of one that is gone is let go of. */
export function standing(s: ViewState, rows: readonly TaskRow[]): ViewState {
  const there = (id: string | null): string | null => (rows.some((r: TaskRow): boolean => r.id === id) ? id : null);
  return { ...s, selected: there(s.selected), details: there(s.details), opened: rows.some((r: TaskRow): boolean => r.id === s.opened && othersOf(r.hosts).length > 0) ? s.opened : null, asking: there(s.asking) };
}

export type Keyed = ViewDo | { readonly kind: 'to-search' };
/** What `key`, pressed by itself in the list, does; null for a key that is not the Task Manager's. `rows` as they are listed. */
export function keyed(key: string, s: ViewState, rows: readonly TaskRow[]): Keyed | null {
  const at: number = rows.findIndex((r: TaskRow): boolean => r.id === s.selected);
  const row: TaskRow | undefined = rows[at];
  const to = (i: number): ViewDo | null => { const r: TaskRow | undefined = rows[Math.max(0, Math.min(rows.length - 1, i))]; return r === undefined ? null : { kind: 'select', id: r.id }; };
  switch (key) {
    case 'ArrowDown': return to(at + 1);
    case 'ArrowUp': return to(at < 0 ? rows.length - 1 : at - 1);
    case 'Home': return to(0);
    case 'End': return to(rows.length - 1);
    case 'Enter': return row === undefined ? null : { kind: 'details', id: s.details === row.id ? null : row.id };
    case 'ArrowRight': return row === undefined || othersOf(row.hosts).length === 0 ? null : { kind: 'hosts', id: row.id };
    case 'ArrowLeft': return s.opened === null ? null : { kind: 'hosts', id: null };
    case 'Delete': case 'Backspace': return row?.kind === 'suspended' ? { kind: 'ask', id: row.id } : null;
    case '/': return { kind: 'to-search' };
    case 'Escape': return s.asking !== null ? { kind: 'ask', id: null } : s.columnsOpen ? { kind: 'columns', open: false } : s.details !== null ? { kind: 'details', id: null } : null;
    default: { const page: Page | undefined = /^[1-9]$/.test(key) ? PAGES[Number(key) - 1] : undefined; return page === undefined ? null : { kind: 'page', to: page.id }; }
  }
}
