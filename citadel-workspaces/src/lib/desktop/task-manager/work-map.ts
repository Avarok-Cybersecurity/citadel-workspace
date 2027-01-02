/** Every computer that helps the apps of this page, once each, and where it stands on the map around this one. Pure. */
import { timeOfDay } from '../time-of-day';
import { HOST_KINDS, othersOf, units, type HostKind, type HostLine } from './hosts';
import type { TaskRow } from './rows';

export interface Helper {
  readonly key: string;
  readonly kind: HostKind;
  readonly name: string;
  readonly running: number;
  readonly done: number;
  /** For how many apps. */
  readonly apps: number;
  /** When it went away, in wall-clock ms; null while it is there for one of them. */
  readonly awayAt: number | null;
}

export function helpersOf(rows: readonly TaskRow[]): readonly Helper[] {
  const all: Map<string, Helper> = new Map<string, Helper>();
  for (const h of rows.flatMap((r: TaskRow): readonly HostLine[] => othersOf(r.hosts))) {
    const was: Helper | undefined = all.get(h.key);
    all.set(h.key, was === undefined ? { key: h.key, kind: h.kind, name: h.name, running: h.running, done: h.done, apps: 1, awayAt: h.awayAt }
      : { ...was, running: was.running + h.running, done: was.done + h.done, apps: was.apps + 1, awayAt: was.awayAt === null || h.awayAt === null ? null : Math.max(was.awayAt, h.awayAt) });
  }
  return [...all.values()].sort((a: Helper, b: Helper): number => HOST_KINDS.indexOf(a.kind) - HOST_KINDS.indexOf(b.kind));
}

export const runningOn = (helpers: readonly Helper[]): number => helpers.reduce((n: number, h: Helper): number => n + h.running, 0);
export const nowWords = (h: Helper): string => (h.awayAt === null ? units(h.running) : `went away ${timeOfDay(h.awayAt)}`);
export const doneWords = (h: Helper): string => `${h.done} done for ${h.apps} ${h.apps === 1 ? 'app' : 'apps'}`;
export const helpWords = (helpers: readonly Helper[]): string => (helpers.length === 0 ? 'none' : `${helpers.length} ${helpers.length === 1 ? 'computer' : 'computers'}, ${units(runningOn(helpers))} out`);

/** In percent of the map. The first stand furthest from each other. */
export interface Spot { readonly x: number; readonly y: number }
export const CENTRE: Spot = { x: 48, y: 50 };
const SPOTS: readonly Spot[] = [{ x: 15, y: 16 }, { x: 84, y: 50 }, { x: 80, y: 12 }, { x: 15, y: 86 }, { x: 80, y: 90 }, { x: 47, y: 94 }, { x: 47, y: 6 }, { x: 13, y: 51 }];
export interface Placed { readonly spot: Spot; readonly helper: Helper; /** Of its line, in px. */ readonly thick: number }
/** As many as there is room for, the ones that do most first; the rest are counted. */
export function placed(helpers: readonly Helper[]): { readonly on: readonly Placed[]; readonly more: number } {
  const most: readonly Helper[] = helpers.length <= SPOTS.length ? helpers : [...helpers].sort((a: Helper, b: Helper): number => b.running - a.running || b.done - a.done).slice(0, SPOTS.length);
  return { on: most.map((helper: Helper, i: number): Placed => ({ helper, spot: SPOTS[i], thick: Math.min(9, 1.5 + helper.running * 1.3) })), more: helpers.length - most.length };
}
