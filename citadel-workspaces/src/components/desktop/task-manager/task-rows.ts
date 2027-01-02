/** The rows of the Task Manager out of what its desktop and its sources say. Pure. */
import { is, UNMEASURED, WAITING } from '@/lib/desktop/task-manager/figure';
import { DESKTOP_ROW, rowsOf, suspendedRow, type Figures, type Readings, type TaskRow } from '@/lib/desktop/task-manager/rows';
import type { DeskEntry } from '../desk-entries';
import type { SuspendedBox } from '../use-app-windows';
import type { RunningApp, TaskDesk } from './task-desk';
import type { StorageRead } from './task-ports';
import type { Glyphs } from './TaskName';
import type { Tasks } from './use-tasks';

type Read = Partial<Figures>;

/** What of this page's own can be known: an estimate by its browser, and the time this window itself took. */
const pageRead = ({ at, page }: Tasks): Read => ({
  mem: at === null ? WAITING : page.heap === null ? UNMEASURED : is(page.heap, 'about'),
  peak: at === null ? WAITING : page.peak === null ? UNMEASURED : is(page.peak, 'about'),
  cpu: page.cost === null ? WAITING : is(page.cost, 'least'),
});

export function readingsOf(desk: TaskDesk, tasks: Tasks, storage: StorageRead): Readings {
  const stored = ({ file }: RunningApp): Read => { const size: number | null = file === null ? null : storage.sizeOf(file); return size === null ? {} : { disk: is(size) }; };
  return new Map<string, Read>([[DESKTOP_ROW, pageRead(tasks)], ...desk.running.map((r: RunningApp): [string, Read] => [r.key, stored(r)])]);
}

export const taskRows = (desk: TaskDesk, readings: Readings): readonly TaskRow[] => rowsOf({
  place: desk.place, running: desk.running, readings,
  suspended: desk.suspended.map(({ entry, card }: SuspendedBox) => ({ id: entry.id, app: entry.appName, open: entry.title === entry.appName ? '' : entry.title, holds: [entry.tooltip, card.said ?? ''].filter((s: string): boolean => s !== '').join('. '), at: entry.at, again: card.can })),
});

export const glyphsOf = (desk: TaskDesk): Glyphs => new Map<string, DeskEntry>([...desk.running.map((r: RunningApp): [string, DeskEntry] => [r.key, r.entry]), ...desk.suspended.map(({ entry, app }: SuspendedBox): [string, DeskEntry] => [suspendedRow(entry.id), app])]);
