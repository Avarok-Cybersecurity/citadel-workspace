/**
 * Tasks and Tidy, in the window manager and nowhere else: a window may be put in a task, a task
 * is named, the last window out takes its task with it, and Tidy lays the shown windows side by
 * side without touching what is put away. Plain state, nothing mocked.
 */
import { EMPTY_STRIP } from '../strip';
import { describe, expect, it } from 'vitest';
import { keptDeskRecord, readDeskRecord } from '../desk-codec';
import { minSizeOf, TITLE_BAR } from '../window-geometry';
import { groupedByTask, tidyRects } from '../window-tasks';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, type Area, type DeskAction, type DeskState, type DeskWindow, type Rect, type WindowApp } from '../window-types';

const AREA: Area = { w: 1200, h: 700 };
const app = (appId: string): WindowApp => ({ kind: 'app', appId });
const run = (actions: readonly DeskAction[], from: DeskState = EMPTY_DESK): DeskState => actions.reduce((s: DeskState, a: DeskAction): DeskState => deskReducer(s, a, AREA), from);
const open = (a: WindowApp): DeskAction => ({ kind: 'open', app: a, reuse: false });
const FOUR: DeskState = run([open({ kind: 'files' }), open(app('a')), open(app('b')), open(app('c'))]);
const taskOf = (state: DeskState, id: number): number | undefined => state.windows.find((w: DeskWindow): boolean => w.id === id)?.task;
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('tasks', () => {
  it('a window put in a new task starts one, named by its number, and others can join it', () => {
    const state: DeskState = run([{ kind: 'task', id: 2, to: 'new' }, { kind: 'task', id: 3, to: 1 }], FOUR);
    expect(state.tasks).toEqual([{ id: 1, name: 'Task 1' }]);
    expect([taskOf(state, 2), taskOf(state, 3), taskOf(state, 1)]).toEqual([1, 1, undefined]);
  });
  it('changes neither the order of the windows nor which has the keyboard', () => {
    const state: DeskState = run([{ kind: 'task', id: 1, to: 'new' }], FOUR);
    expect(state.windows.map((w: DeskWindow): number => w.id)).toEqual([1, 2, 3, 4]);
    expect(state.focused).toBe(4);
  });
  it('is renamed, to a trimmed name of at most 40 characters, and never to nothing', () => {
    const one: DeskState = run([{ kind: 'task', id: 2, to: 'new' }], FOUR);
    expect(run([{ kind: 'name-task', task: 1, name: '  Incident 214 review ' }], one).tasks[0].name).toBe('Incident 214 review');
    expect(run([{ kind: 'name-task', task: 1, name: 'x'.repeat(90) }], one).tasks[0].name).toHaveLength(40);
    expect(run([{ kind: 'name-task', task: 1, name: '   ' }], one)).toBe(one);
  });
  it('goes when its last window leaves it or is closed', () => {
    const one: DeskState = run([{ kind: 'task', id: 2, to: 'new' }, { kind: 'task', id: 3, to: 1 }], FOUR);
    expect(run([{ kind: 'task', id: 2, to: null }], one).tasks).toHaveLength(1);
    expect(run([{ kind: 'task', id: 2, to: null }, { kind: 'close', id: 3 }], one).tasks).toEqual([]);
  });
  it('refuses a task that does not exist', () => {
    expect(run([{ kind: 'task', id: 2, to: 9 }], FOUR)).toBe(FOUR);
  });
  it('groups the taskbar: windows in no task first, then each task in the order it was made, windows in the order they were opened', () => {
    const state: DeskState = run([{ kind: 'task', id: 3, to: 'new' }, { kind: 'task', id: 1, to: 'new' }, { kind: 'task', id: 4, to: 1 }, { kind: 'focus', id: 3 }], FOUR);
    expect(groupedByTask(state).map((g) => [g.task?.name ?? null, g.windows.map((w: DeskWindow): number => w.id)])).toEqual([[null, [2]], ['Task 1', [3, 4]], ['Task 2', [1]]]);
  });
  it('is kept with the desktop, and a desktop kept before tasks reads as having none', () => {
    const state: DeskState = run([{ kind: 'task', id: 2, to: 'new' }], FOUR);
    const kept: unknown = structuredClone(keptDeskRecord({ nodes: [{ node: 'n', at: 1, memory: { desk: state, recents: [], folder: null, home: null } }], style: null, themes: [], strip: EMPTY_STRIP }));
    expect(readDeskRecord(kept).nodes[0].memory.desk).toEqual(state);
    type Old = { nodes: { desk: { tasks?: unknown; windows: { task?: number }[] } }[] };
    const old: Old = kept as Old;
    delete old.nodes[0].desk.tasks; old.nodes[0].desk.windows.forEach((w) => { delete w.task; });
    expect(readDeskRecord(old).nodes[0].memory.desk.tasks).toEqual([]);
  });
});

describe('Tidy', () => {
  it('lays every shown window side by side, inside the room, none over another', () => {
    for (const n of [1, 2, 3, 4, 5, 7]) {
      const rects: Rect[] = tidyRects(n, AREA);
      expect(rects).toHaveLength(n);
      rects.forEach((r: Rect, i: number): void => {
        expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= AREA.w && r.y + r.h <= AREA.h, `${n} windows, #${i}`).toBe(true);
        rects.slice(i + 1).forEach((other: Rect): void => expect(overlap(r, other)).toBe(false));
      });
    }
  });
  it('leaves what is put away where it was, un-maximises what it lays out, and keeps the keyboard where it is', () => {
    const before: DeskState = run([{ kind: 'toggle-maximise', id: 2 }, { kind: 'minimise', id: 1 }, { kind: 'focus', id: 3 }], FOUR);
    const tidy: DeskState = run([{ kind: 'tidy' }], before);
    const of = (s: DeskState, id: number): DeskWindow => s.windows.find((w: DeskWindow): boolean => w.id === id) as DeskWindow;
    expect(of(tidy, 1)).toBe(of(before, 1));
    expect(of(tidy, 2).mode).toBe('normal');
    expect(tidy.focused).toBe(3);
    expect(tidy.windows.map((w: DeskWindow): number => w.id)).toEqual(before.windows.map((w: DeskWindow): number => w.id));
    const shown: Rect[] = [2, 3, 4].map((id: number): Rect => of(tidy, id).rect);
    shown.forEach((r: Rect, i: number): void => shown.slice(i + 1).forEach((o: Rect): void => expect(overlap(r, o)).toBe(false)));
  });
  it('gives each window a cell it fits, and steps them when the room has no such grid, every title bar in reach', () => {
    // A file browser is at least 380 wide: four windows in 740 do not fit two by two.
    const small: Area = { w: 740, h: 640 };
    const open: DeskAction[] = [{ kind: 'open', app: { kind: 'files' }, reuse: false }, ...['a', 'b', 'c'].map((appId: string): DeskAction => ({ kind: 'open', app: { kind: 'app', appId }, reuse: false }))];
    const tidy: DeskState = [...open, { kind: 'focus', id: 2 } as DeskAction, { kind: 'tidy' } as DeskAction].reduce((s: DeskState, action: DeskAction): DeskState => deskReducer(s, action, small), EMPTY_DESK);
    const rects: Rect[] = tidy.windows.map((w: DeskWindow): Rect => w.rect);
    tidy.windows.forEach((w: DeskWindow): void => {
      const min: { w: number; h: number } = minSizeOf(w.app);
      expect(w.rect.w >= min.w && w.rect.h >= min.h, `window ${w.id} is smaller than it may be`).toBe(true);
      expect(w.rect.x >= 0 && w.rect.y >= 0 && w.rect.x + w.rect.w <= small.w && w.rect.y + w.rect.h <= small.h, `window ${w.id} is outside the room`).toBe(true);
    });
    // In the order they are stacked, each one's bar clears the one over it: its top-left corner is not covered.
    rects.forEach((r: Rect, i: number): void => rects.slice(i + 1).forEach((over: Rect): void => expect(over.x > r.x && over.y >= r.y + TITLE_BAR, 'a title bar is covered').toBe(true)));
    expect(tidy.windows[tidy.windows.length - 1].id).toBe(2);
    // With room for it, the same four are side by side.
    const roomy: DeskState = [...open, { kind: 'tidy' } as DeskAction].reduce((s: DeskState, action: DeskAction): DeskState => deskReducer(s, action, { w: 1600, h: 900 }), EMPTY_DESK);
    const laid: Rect[] = roomy.windows.map((w: DeskWindow): Rect => w.rect);
    laid.forEach((r: Rect, i: number): void => laid.slice(i + 1).forEach((o: Rect): void => expect(overlap(r, o)).toBe(false)));
  });
  it('is the same desktop when nothing is shown', () => {
    expect(run([{ kind: 'tidy' }])).toBe(EMPTY_DESK);
  });
});
