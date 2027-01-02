/**
 * What a start bar shows of the windows and the desktops, worked out once for every bar: how each
 * window stands, the windows of one app together, the windows of one task together, and the
 * desktops by number. No DOM, no clock, no look and no bar: state in, what to show out.
 */
import type { DeskTask } from '../window-types';

/** In front; open behind it; asking the person for something; put away. */
export type Standing = 'front' | 'open' | 'asking' | 'minimised';
export const STANDING_WORDS: { readonly [K in Standing]: string } = { front: 'in front', open: 'open', asking: 'asking for you', minimised: 'minimised' };

/** A window as the desktop knows it, before the bar has judged it. */
export interface WindowIn {
  readonly id: number;
  /** What runs in it, whatever file it is open on: two windows of one app share this. */
  readonly app: string;
  readonly name: string;
  readonly appName: string;
  readonly minimised: boolean;
  /** It waits for the person: a name for its file, an answer. */
  readonly asking: boolean;
  readonly task: number | null;
}
export interface BarWindow { readonly id: number; readonly app: string; readonly name: string; readonly appName: string; readonly standing: Standing; readonly task: number | null }

export function standingOf(win: WindowIn, focused: number | null): Standing {
  if (focused === win.id && !win.minimised) return 'front';
  if (win.asking) return 'asking';
  return win.minimised ? 'minimised' : 'open';
}

/** The windows in the order they were opened (a box does not jump when its window comes forward), each with how it stands. */
export function barWindows(windows: readonly WindowIn[], focused: number | null): BarWindow[] {
  return [...windows].sort((a: WindowIn, b: WindowIn): number => a.id - b.id)
    .map((w: WindowIn): BarWindow => ({ id: w.id, app: w.app, name: w.name, appName: w.appName, standing: standingOf(w, focused), task: w.task }));
}

/** The windows of one app, as one thing in the bar. */
export interface AppStack { readonly app: string; readonly appName: string; readonly windows: readonly BarWindow[]; readonly standing: Standing; readonly front: BarWindow | null }

/** How several windows stand together: in front if one is, else asking if one is, put away only if all are. */
export function standingTogether(windows: readonly BarWindow[]): Standing {
  if (windows.some((w: BarWindow): boolean => w.standing === 'front')) return 'front';
  if (windows.some((w: BarWindow): boolean => w.standing === 'asking')) return 'asking';
  return windows.every((w: BarWindow): boolean => w.standing === 'minimised') ? 'minimised' : 'open';
}

/** One stack per app, where its first window stands. */
export function byApp(windows: readonly BarWindow[]): AppStack[] {
  const stacks: Map<string, BarWindow[]> = new Map();
  for (const win of windows) stacks.set(win.app, [...(stacks.get(win.app) ?? []), win]);
  return [...stacks.entries()].map(([app, of]: [string, BarWindow[]]): AppStack => ({ app, appName: of[0].appName, windows: of, standing: standingTogether(of), front: of.find((w: BarWindow): boolean => w.standing === 'front') ?? null }));
}

/** The windows of one task, or of none. */
export interface TaskRun { readonly task: DeskTask | null; readonly windows: readonly BarWindow[] }

/** Windows in no task first, then each task as it was made; a task with no window is left out. */
export function byTask(windows: readonly BarWindow[], tasks: readonly DeskTask[]): TaskRun[] {
  const known: ReadonlySet<number> = new Set(tasks.map((t: DeskTask): number => t.id));
  const loose: BarWindow[] = windows.filter((w: BarWindow): boolean => w.task === null || !known.has(w.task));
  const runs: TaskRun[] = tasks.map((task: DeskTask): TaskRun => ({ task, windows: windows.filter((w: BarWindow): boolean => w.task === task.id) })).filter((r: TaskRun): boolean => r.windows.length > 0);
  return loose.length === 0 ? runs : [{ task: null, windows: loose }, ...runs];
}

export const windowWords = (win: BarWindow): string => (win.name === win.appName ? `${win.name}, ${STANDING_WORDS[win.standing]}` : `${win.name}, ${win.appName}, ${STANDING_WORDS[win.standing]}`);
export const stackWords = (stack: AppStack): string => `${stack.appName}, ${stack.windows.length} windows${stack.front === null ? '' : `, ${stack.front.name} in front`}${stack.standing === 'asking' ? ', one is asking for you' : ''}`;

/** A desktop in the bar: its number is its place in the row. */
export interface BarDesk { readonly id: string; readonly name: string; readonly number: number; readonly of: number; readonly current: boolean; readonly words: string }

/** `away`: the person is looking at the organisation, so no desktop is the one they are on. */
export function barDesks(desks: readonly { readonly id: string; readonly name: string }[], current: string, away: boolean): BarDesk[] {
  return desks.map(({ id, name }: { readonly id: string; readonly name: string }, i: number): BarDesk => ({ id, name, number: i + 1, of: desks.length, current: id === current && !away, words: `${name}, desktop ${i + 1} of ${desks.length}` }));
}
