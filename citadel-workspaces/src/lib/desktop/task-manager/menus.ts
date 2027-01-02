/** The Task Manager's menus in the desktop's bar: its pages and columns and what can be done with the row chosen. Pure. */
import { LINE, row, type OwnItem, type OwnMenu, type OwnRow } from '../bar/own-menus';
import { COLUMN_IDS, COLUMNS, PAGES, type ColumnId, type Page } from './columns';
import { AGAIN, type Filter, type TaskRow } from './rows';
import { othersOf, type HostLine } from './hosts';
import type { Pace, ViewDo, ViewState } from './view-state';

/** What can be done with a row, as the window does it. */
export interface RowActs { readonly suspend: (row: TaskRow) => void; readonly resume: (row: TaskRow) => void; readonly close: (row: TaskRow) => void; readonly show: (row: TaskRow) => void; /** Takes back what runs for it on these computers. */ readonly stopWork: (row: TaskRow, hosts: readonly string[]) => void }

export const FILTERS: readonly { readonly id: Filter; readonly label: string }[] = [{ id: 'all', label: 'All' }, { id: 'running', label: 'Running' }, { id: 'suspended', label: 'Suspended' }];
const PACES: readonly { readonly id: string; readonly pace: Pace; readonly label: string }[] = [{ id: 'second', pace: 1, label: 'Every second' }, { id: 'five', pace: 5, label: 'Every 5 seconds' }, { id: 'paused', pace: null, label: 'Paused' }];
const NO_ROW: string = 'Choose a row first';
const nothing = (): void => undefined;

/** The caps of Enter and Delete are drawn, not pressed: the list takes those keys itself (view-state.ts), so that a control with the keyboard keeps them. */
/** Why `what` cannot be done with the row chosen; null when it can. */
export function offFor(chosen: TaskRow | null, what: 'suspend' | 'resume' | 'close' | 'throw'): string | null {
  if (chosen === null) return NO_ROW;
  if (chosen.kind === 'desktop') return 'Not for the desktop itself';
  const suspended: boolean = chosen.kind === 'suspended';
  if (what === 'close' || what === 'suspend') return suspended ? 'It is suspended' : what === 'suspend' && !chosen.suspends ? 'This app cannot be suspended' : null;
  return suspended ? null : 'It is running';
}

/** The computers that have work of `row` which can still be taken back. */
export const stoppable = (row: TaskRow): readonly HostLine[] => othersOf(row.hosts).filter((h: HostLine): boolean => h.running > h.stopping);
export const stopWords = (h: HostLine): string => `Stop ${h.running - h.stopping} on ${h.name}`;
const countOf = (hosts: readonly HostLine[]): number => hosts.reduce((n: number, h: HostLine): number => n + h.running - h.stopping, 0);

export interface MenusAsked { readonly state: ViewState; /** The columns a person has on, in room or not. */ readonly asked: readonly ColumnId[]; readonly chosen: TaskRow | null; readonly act: (what: ViewDo) => void; readonly acts: RowActs }
export function taskMenus({ state, asked, chosen, act, acts }: MenusAsked): readonly OwnMenu[] {
  const on = (id: string, label: string, off: string | null, run: (r: TaskRow) => void, keys: readonly string[] = []): OwnRow => row(id, label, chosen === null ? nothing : (): void => run(chosen), { off, keys });
  const hosts: readonly HostLine[] = chosen === null ? [] : stoppable(chosen);
  const noWork: string | null = chosen === null ? NO_ROW : hosts.length === 0 ? 'No other computer works for it now' : null;
  return [
    { id: 'view', label: 'View', rows: [
      ...PAGES.map((p: Page, i: number): OwnItem => row(`page-${p.id}`, p.label, (): void => act({ kind: 'page', to: p.id }), { mark: p.id === state.page ? 'radio' : 'none', keys: [String(i + 1)] })),
      LINE,
      { kind: 'more', id: 'columns', label: 'Columns', rows: COLUMN_IDS.map((c: ColumnId): OwnItem => row(`column-${c}`, COLUMNS[c].label, (): void => act({ kind: 'column', id: c, on: !asked.includes(c) }), { mark: asked.includes(c) ? 'tick' : 'none' })) },
      { kind: 'more', id: 'show', label: 'Show', rows: FILTERS.map((f): OwnItem => row(`show-${f.id}`, f.label, (): void => act({ kind: 'filter', to: f.id }), { mark: f.id === state.filter ? 'radio' : 'none' })) },
      { kind: 'more', id: 'update', label: 'Update', rows: PACES.map((p): OwnItem => row(`update-${p.id}`, p.label, (): void => act({ kind: 'pace', to: p.pace }), { mark: p.pace === state.pace ? 'radio' : 'none' })) },
    ] },
    { id: 'app', label: 'App', rows: [
      on('details', 'Details', chosen === null ? NO_ROW : null, (r: TaskRow): void => act({ kind: 'details', id: r.id }), ['↵']),
      on('show', 'Show its window', chosen?.kind === 'running' ? null : chosen === null ? NO_ROW : 'It has no window', acts.show),
      LINE,
      on('suspend', 'Suspend', offFor(chosen, 'suspend'), acts.suspend), on('resume', AGAIN[chosen?.again ?? 'resume'], offFor(chosen, 'resume'), acts.resume), on('close-it', 'Close', offFor(chosen, 'close'), acts.close),
      LINE,
      on('throw', 'Throw away…', offFor(chosen, 'throw'), (r: TaskRow): void => act({ kind: 'ask', id: r.id }), ['Del']),
    ] },
    { id: 'work', label: 'Work', rows: [
      on('hosts', 'Show where its work is done', chosen === null ? NO_ROW : othersOf(chosen.hosts).length === 0 ? 'It handed work to no other computer' : null, (r: TaskRow): void => act({ kind: 'hosts', id: state.opened === r.id ? null : r.id }), ['→']),
      LINE,
      ...hosts.map((h: HostLine): OwnItem => on(`stop-${h.key}`, stopWords(h), null, (r: TaskRow): void => acts.stopWork(r, [h.key]))),
      on('stop-all', noWork === null ? `Stop all ${countOf(hosts)} units of this app` : 'Stop all units of this app', noWork, (r: TaskRow): void => acts.stopWork(r, hosts.map((h: HostLine): string => h.key))),
    ] },
  ];
}
