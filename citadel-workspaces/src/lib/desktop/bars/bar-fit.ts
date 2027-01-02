/**
 * What of a bar's windows fits, decided before anything is drawn: from the bar's own measures
 * (bar-spec.ts) and what it has to hold, which windows carry a name, whether the windows of an
 * app stand together, whether the search is a field or a glyph, how many suspended boxes show,
 * whether the VPN's word, the day and the other desktops' markers are drawn, and which windows
 * wait behind "+n". One rule for every bar; a bar differs only in its numbers.
 *
 * It gives way in this order, each step only when the one before was not enough: fewer names,
 * the search as a glyph, an app's windows together, one suspended box and a count, the VPN's word
 * and the day (both still said to whoever asks), the desktops but the current one, Tidy (it
 * is in the Window menu and the ground's too), a call's time (the call itself stays), and last
 * the windows at the end behind "+n". Nothing is ever cut off or pushed out of the bar. A bar
 * that keeps its search field longer than its names (bar-spec.ts `keeps`) swaps the first two.
 */
import type { DeskTask } from '../window-types';
import type { BarFit, NameLevel } from './bar-spec';
import { byApp, byTask, type AppStack, type BarWindow, type TaskRun } from './bar-state';

/** Where the bar names a task before its windows: the widest the name is let be. */
export const TASK_NAME_MOST: number = 132;
const TASK_NAME_PAD: number = 10;
/** Between two tasks' windows, beyond the gap between two windows. */
export const TASK_GAP: number = 8;

export type LaidItem =
  | { readonly kind: 'window'; readonly window: BarWindow; readonly named: boolean; readonly width: number }
  | { readonly kind: 'stack'; readonly stack: AppStack; readonly named: boolean; readonly width: number };
export interface LaidRun { readonly task: DeskTask | null; readonly nameWidth: number; readonly items: readonly LaidItem[] }

export interface FitInput {
  readonly fit: BarFit;
  /** The desktop's width. */
  readonly widthPx: number;
  /** The look writes a word beside the mark. */
  readonly startWord: boolean;
  readonly windows: readonly BarWindow[];
  readonly tasks: readonly DeskTask[];
  readonly desks: number;
  /** How many apps are suspended, and the most boxes the desktop lets stand for them. */
  readonly suspended: number;
  readonly boxesMost: number;
  readonly call: boolean;
  /** The VPN's word beside its shield; null where nothing is known of a VPN. */
  readonly vpnWord: string | null;
  readonly clockLetters: number;
  /** The clock's first line alone, in characters. */
  readonly timeLetters: number;
}

export interface BarLayout {
  readonly names: NameLevel;
  readonly stacked: boolean;
  readonly search: 'field' | 'icon';
  readonly runs: readonly LaidRun[];
  /** The windows behind "+n". */
  readonly rest: readonly BarWindow[];
  /** Suspended boxes drawn, the "+n" one among them. */
  readonly boxes: number;
  /** Whether the VPN's word stands beside its shield, the day under the time, and every desktop's marker beside the current one's. */
  readonly words: boolean;
  readonly allDesks: boolean;
  /** Tidy stands in the bar. */
  readonly tidy: boolean;
  /** A running call says how long it has run. */
  readonly callTime: boolean;
  /** A named window's box, px: as wide as the room lets it be, between the bar's least and most. */
  readonly namedWidth: number;
  /** What the bar's content takes, px. */
  readonly widthPx: number;
  readonly clockWidth: number;
  readonly vpnWidth: number;
}

interface Shape { readonly names: NameLevel; readonly stacked: boolean; readonly search: 'field' | 'icon'; readonly boxes: number; readonly words: boolean; readonly allDesks: boolean; readonly tidy: boolean; readonly callTime: boolean }

/** Beside a name in its box, beyond the plate: the gap before it and the box's own padding. */
const NAME_PAD: number = 10;
/** The name an item carries in the bar: a window's own, and for an app's windows the one in front's, else the app's. */
export const shownName = (item: LaidItem): string => (item.kind === 'window' ? item.window.name : item.stack.front?.name ?? item.stack.appName);
const lettersMost = (runs: readonly LaidRun[]): number => Math.max(0, ...runs.flatMap((run: LaidRun): number[] => run.items.filter((item: LaidItem): boolean => item.named).map((item: LaidItem): number => shownName(item).length)));

const taskNameWidth = (task: DeskTask | null, fit: BarFit): number => (task === null ? 0 : Math.min(TASK_NAME_MOST, task.name.length * fit.letter + TASK_NAME_PAD));

function laid(run: TaskRun, { names, stacked }: Shape, fit: BarFit, namedWidth: number): LaidRun {
  const named = (front: boolean): boolean => names === 'all' || (names === 'front' && front);
  const width = (isNamed: boolean): number => (isNamed ? namedWidth : fit.plate);
  const one = (window: BarWindow): LaidItem => { const isNamed: boolean = named(window.standing === 'front'); return { kind: 'window', window, named: isNamed, width: width(isNamed) }; };
  const items: LaidItem[] = !stacked ? run.windows.map(one) : byApp(run.windows).map((stack: AppStack): LaidItem => {
    if (stack.windows.length === 1) return one(stack.windows[0]);
    const isNamed: boolean = named(stack.front !== null);
    return { kind: 'stack', stack, named: isNamed, width: width(isNamed) + fit.count + fit.stackStep * (Math.min(stack.windows.length, fit.stackMost) - 1) };
  });
  return { task: run.task, nameWidth: taskNameWidth(run.task, fit), items };
}

const runsWidth = (runs: readonly LaidRun[], fit: BarFit): number => runs.reduce((sum: number, run: LaidRun, i: number): number =>
  sum + (i > 0 ? TASK_GAP + fit.between : 0) + (run.nameWidth > 0 ? run.nameWidth + fit.between : 0) + run.items.reduce((w: number, item: LaidItem, k: number): number => w + item.width + (k > 0 ? fit.between : 0), 0), 0);

/** Everything but the windows. */
function aroundWidth(input: FitInput, shape: Shape): { readonly total: number; readonly clock: number; readonly vpn: number } {
  const { fit } = input;
  const clock: number = fit.clock + (shape.words ? input.clockLetters : input.timeLetters) * fit.letter;
  const vpn: number = input.vpnWord === null ? 0 : fit.vpn + (shape.words ? input.vpnWord.length * fit.letter : 0);
  const desks: number = 2 * fit.deskTool + (shape.allDesks ? input.desks : Math.min(input.desks, 1)) * fit.desk + fit.deskOn;
  const total: number = fit.pad + fit.start + (input.startWord ? fit.startWord : 0) + (shape.search === 'field' ? fit.findField : fit.findIcon) + (shape.tidy ? fit.tidy : 0) + desks + shape.boxes * fit.box + (input.call ? (shape.callTime ? fit.call : fit.callLeast) : 0) + vpn + clock;
  return { total, clock, vpn };
}

/** The shapes a bar may take, the fullest first. */
function shapesOf({ fit, suspended, boxesMost, widthPx }: FitInput): Shape[] {
  const boxes: number = Math.min(suspended, boxesMost);
  const last: NameLevel = fit.names[fit.names.length - 1];
  const full = { boxes, words: true, allDesks: true, tidy: true, callTime: true } as const;
  const at = (names: NameLevel, search: 'field' | 'icon'): Shape => ({ names, stacked: false, search, ...full });
  // Below the width it opens out at, a bar starts from its tightest: it is that bar's look, not a want of room.
  const open: Shape[] = widthPx < fit.openFrom ? [at(last, 'icon')]
    : fit.keeps === 'names' ? fit.names.flatMap((names: NameLevel): Shape[] => [at(names, 'field'), at(names, 'icon')])
    : [...fit.names.map((names: NameLevel): Shape => at(names, 'field')), at(last, 'icon')];
  const together: Shape = { ...at(last, 'icon'), stacked: true };
  const oneBox: Shape = { ...together, boxes: Math.min(boxes, 1) };
  const bare: Shape = { ...oneBox, words: false, allDesks: false };
  return [...open, together, oneBox, { ...oneBox, words: false }, bare, { ...bare, tidy: false }, { ...bare, tidy: false, callTime: false }];
}

export function barLayout(input: FitInput): BarLayout {
  const { fit, windows, tasks } = input;
  const room: number = input.widthPx - fit.inset;
  const runs: TaskRun[] = byTask(windows, tasks);
  const shapes: Shape[] = shapesOf(input);
  const drawn = (shape: Shape, rest: readonly BarWindow[], from: readonly TaskRun[]): BarLayout => {
    const around: ReturnType<typeof aroundWidth> = aroundWidth(input, shape);
    const more: number = rest.length === 0 ? 0 : fit.between + fit.plate + fit.count;
    const at = (namedWidth: number): BarLayout => {
      const laidRuns: LaidRun[] = from.map((run: TaskRun): LaidRun => laid(run, shape, fit, namedWidth));
      return { ...shape, runs: laidRuns, rest, namedWidth, widthPx: around.total + runsWidth(laidRuns, fit) + more, clockWidth: around.clock, vpnWidth: around.vpn };
    };
    const least: BarLayout = at(fit.namedLeast);
    const named: number = least.runs.reduce((n: number, run: LaidRun): number => n + run.items.filter((item: LaidItem): boolean => item.named).length, 0);
    // What is left over widens the named boxes, all alike, as far as the longest name among them needs and no further than the bar's most.
    const letters: number = Math.ceil(lettersMost(least.runs) * fit.letter) + NAME_PAD;
    const needed: number = Math.max(fit.namedLeast, Math.min(fit.named, fit.nameAt === 'beside' ? letters + fit.plate : Math.max(letters, fit.plate)));
    return named === 0 || least.widthPx >= room ? least : at(Math.min(needed, fit.namedLeast + Math.floor((room - least.widthPx) / named)));
  };
  for (const shape of shapes) {
    const layout: BarLayout = drawn(shape, [], runs);
    if (layout.widthPx <= room) return layout;
  }
  // Still too much: the windows at the end wait behind "+n", the one in front never among them while another can go.
  const tightest: Shape = shapes[shapes.length - 1];
  const kept: BarWindow[] = [...windows];
  const rest: BarWindow[] = [];
  while (kept.length > 1) {
    const at: number = kept.length - 1 - (kept[kept.length - 1].standing === 'front' ? 1 : 0);
    rest.unshift(...kept.splice(at, 1));
    const layout: BarLayout = drawn(tightest, [...rest].sort((a: BarWindow, b: BarWindow): number => a.id - b.id), byTask(kept, tasks));
    if (layout.widthPx <= room) return layout;
  }
  return drawn(tightest, [...rest].sort((a: BarWindow, b: BarWindow): number => a.id - b.id), byTask(kept, tasks));
}
