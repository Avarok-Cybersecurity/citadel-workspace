/**
 * Tasks and Tidy: the part of the window manager a classic desktop does not have. A person puts
 * windows under a job ("Incident 214 review") and a look may group its taskbar by it; Tidy lays
 * the shown windows side by side. Pure, like the rest: state in, state out.
 */
import { clampRect, minSizeOf, type Size } from './window-geometry';
import type { Area, DeskState, DeskTask, DeskWindow, Rect } from './window-types';

export const MAX_TASK_NAME: number = 40;
/** The gap Tidy leaves round and between windows. */
export const TIDY_GAP: number = 8;
/** How far each stepped window stands from the one under it: clear of the tallest title bar a look may have (TOKEN_LIMITS.titleHeight). */
export const TIDY_STEP: number = 56;

/** The state without the tasks no window is in. */
export function withLiveTasks(state: DeskState): DeskState {
  const used: Set<number> = new Set(state.windows.flatMap((w: DeskWindow): number[] => (w.task === undefined ? [] : [w.task])));
  return state.tasks.every((t: DeskTask): boolean => used.has(t.id)) ? state : { ...state, tasks: state.tasks.filter((t: DeskTask): boolean => used.has(t.id)) };
}

export function tasked(state: DeskState, id: number, to: number | 'new' | null): DeskState {
  const win: DeskWindow | undefined = state.windows.find((w: DeskWindow): boolean => w.id === id);
  if (win === undefined || (typeof to === 'number' && !state.tasks.some((t: DeskTask): boolean => t.id === to))) return state;
  if ((to ?? undefined) === win.task) return state;
  const made: DeskTask | null = to === 'new' ? ((n: number): DeskTask => ({ id: n, name: `Task ${n}` }))(Math.max(0, ...state.tasks.map((t: DeskTask): number => t.id)) + 1) : null;
  const task: number | null = made?.id ?? (to === 'new' ? null : to);
  const { task: _left, ...bare } = win;
  const next: DeskWindow = task === null ? bare : { ...bare, task };
  return withLiveTasks({ ...state, tasks: made === null ? state.tasks : [...state.tasks, made], windows: state.windows.map((w: DeskWindow): DeskWindow => (w.id === id ? next : w)) });
}

export function named(state: DeskState, task: number, name: string): DeskState {
  const clean: string = name.trim().slice(0, MAX_TASK_NAME);
  if (clean === '' || !state.tasks.some((t: DeskTask): boolean => t.id === task && t.name !== clean)) return state;
  return { ...state, tasks: state.tasks.map((t: DeskTask): DeskTask => (t.id === task ? { ...t, name: clean } : t)) };
}

/** `n` cells side by side in `cols` columns (the squarest grid when not said), filling the room; a short last row shares its width. */
export function tidyRects(n: number, area: Area, cols: number = Math.ceil(Math.sqrt(n))): Rect[] {
  if (n <= 0) return [];
  const rows: number = Math.ceil(n / cols);
  const h: number = Math.floor((area.h - TIDY_GAP * (rows + 1)) / rows);
  return Array.from({ length: n }, (_: unknown, i: number): Rect => {
    const row: number = Math.floor(i / cols);
    const inRow: number = row === rows - 1 ? n - cols * (rows - 1) : cols;
    const w: number = Math.floor((area.w - TIDY_GAP * (inRow + 1)) / inRow);
    return { x: TIDY_GAP + (i % cols) * (w + TIDY_GAP), y: TIDY_GAP + row * (h + TIDY_GAP), w, h };
  });
}

/** A grid in which every window is given at least its smallest size: the squarest first, then wider, then narrower. null when the room has none. */
function gridFor(shown: readonly DeskWindow[], area: Area): Rect[] | null {
  const n: number = shown.length;
  const square: number = Math.ceil(Math.sqrt(n));
  const tries: number[] = [square, ...Array.from({ length: n - square }, (_: unknown, i: number): number => square + 1 + i), ...Array.from({ length: square - 1 }, (_: unknown, i: number): number => square - 1 - i)];
  for (const cols of tries) {
    const rects: Rect[] = tidyRects(n, area, cols);
    if (shown.every((w: DeskWindow, i: number): boolean => { const min: Size = minSizeOf(w.app); return rects[i].w >= min.w && rects[i].h >= min.h; })) return rects;
  }
  return null;
}

/** Windows too large to stand side by side, stepped down and right in the order they are stacked, so each one's title bar clears the next. */
function stepped(inStack: readonly DeskWindow[], area: Area): Rect[] {
  const run: number = (inStack.length - 1) * TIDY_STEP;
  return inStack.map((win: DeskWindow, i: number): Rect => {
    const min: Size = minSizeOf(win.app);
    const w: number = Math.min(area.w, Math.max(min.w, area.w - 2 * TIDY_GAP - run));
    const h: number = Math.min(area.h, Math.max(min.h, area.h - 2 * TIDY_GAP - run));
    return { x: Math.min(TIDY_GAP + i * TIDY_STEP, area.w - w), y: Math.min(TIDY_GAP + i * TIDY_STEP, area.h - h), w, h };
  });
}

/**
 * The shown windows side by side in the order they were opened, each at least its smallest size;
 * where the room has no such grid they are stepped instead, every title bar in reach. What is put
 * away is left alone, and the keyboard stays where it is.
 */
export function tidied(state: DeskState, area: Area): DeskState {
  const inStack: DeskWindow[] = state.windows.filter((w: DeskWindow): boolean => !w.minimised);
  if (inStack.length === 0) return state;
  const opened: DeskWindow[] = [...inStack].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const grid: Rect[] | null = gridFor(opened, area);
  const placed: Map<number, Rect> = grid !== null
    ? new Map(opened.map((w: DeskWindow, i: number): [number, Rect] => [w.id, grid[i]]))
    : new Map(stepped(inStack, area).map((rect: Rect, i: number): [number, Rect] => [inStack[i].id, rect]));
  return { ...state, windows: state.windows.map((w: DeskWindow): DeskWindow => { const rect: Rect | undefined = placed.get(w.id); return rect === undefined ? w : { ...w, mode: 'normal', rect: clampRect(rect, area, minSizeOf(w.app)) }; }) };
}

export interface TaskGroup { readonly task: DeskTask | null; readonly windows: readonly DeskWindow[] }
/** The taskbar's groups: windows in no task first, then each task as it was made; windows in the order they were opened. */
export function groupedByTask(state: DeskState): TaskGroup[] {
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const loose: DeskWindow[] = inOrder.filter((w: DeskWindow): boolean => w.task === undefined);
  const groups: TaskGroup[] = state.tasks.map((task: DeskTask): TaskGroup => ({ task, windows: inOrder.filter((w: DeskWindow): boolean => w.task === task.id) }));
  return loose.length === 0 ? groups : [{ task: null, windows: loose }, ...groups];
}
