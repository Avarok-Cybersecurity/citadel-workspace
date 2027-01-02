/** The rows of the Task Manager out of what its desktop and its sources say. Pure. */
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import { pageCpu, pageMemory, silentFor, takenBy } from '@/lib/desktop/task-manager/app-reads';
import { hostsOf, type Hosts, type NameOf } from '@/lib/desktop/task-manager/hosts';
import { is, WAITING } from '@/lib/desktop/task-manager/figure';
import { movedBy } from '@/lib/desktop/task-manager/net-reads';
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
  mem: at === null ? WAITING : pageMemory(page.heap),
  peak: at === null ? WAITING : pageMemory(page.peak),
  cpu: pageCpu(page.cost),
});

export function readingsOf(desk: TaskDesk, tasks: Tasks, storage: StorageRead): Readings {
  const stored = ({ file }: RunningApp): Read => { const size: number | null = file === null ? null : storage.sizeOf(file); return size === null ? {} : { disk: is(size) }; };
  const apps: AppUses | null = tasks.known.apps ?? null;
  const counted: Set<string> = new Set<string>();
  // The agent counts by installed app: the first of its windows has the figure.
  const moved = ({ key }: RunningApp): Read => {
    if (apps === null) return movedBy(tasks.net, '', true);
    const install: string | null = apps.get(key)?.installId ?? null;
    const first: boolean = install === null || !counted.has(install);
    if (install !== null) counted.add(install);
    return movedBy(tasks.net, install, first);
  };
  return new Map<string, Read>([[DESKTOP_ROW, pageRead(tasks)], ...desk.running.map((r: RunningApp): [string, Read] => [r.key, { ...stored(r), ...takenBy(apps, r.key), ...moved(r) }])]);
}

export const taskRows = (desk: TaskDesk, readings: Readings, apps: AppUses | null, nameOf: NameOf, at: number): readonly TaskRow[] => rowsOf({
  place: desk.place, running: desk.running, readings,
  hosts: new Map(desk.running.map((r: RunningApp): readonly [string, Hosts] => [r.key, hostsOf(apps, r.key, nameOf, at)])),
  silent: new Map([...apps ?? []].flatMap(([key, use]: readonly [string, AppUse]): readonly (readonly [string, number])[] => { const s: number | null = silentFor(use); return s === null ? [] : [[key, s]]; })),
  suspended: desk.suspended.map(({ entry, card }: SuspendedBox) => ({ id: entry.id, app: entry.appName, open: entry.title === entry.appName ? '' : entry.title, holds: [entry.tooltip, card.said ?? ''].filter((s: string): boolean => s !== '').join('. '), at: entry.at, kept: entry.kept?.bytes.byteLength ?? null, again: card.can })),
});

export const glyphsOf = (desk: TaskDesk): Glyphs => new Map<string, DeskEntry>([...desk.running.map((r: RunningApp): [string, DeskEntry] => [r.key, r.entry]), ...desk.suspended.map(({ entry, app }: SuspendedBox): [string, DeskEntry] => [suspendedRow(entry.id), app])]);
