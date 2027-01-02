/**
 * The window manager: every change to a desktop (its windows here, its icons in icon-places.ts), as a pure function of the state, the
 * action and the room there is. Open, focus, move, resize, minimise, maximise, snap to a half,
 * close, and the order they are stacked in. The shell (components/desktop) turns pointer and key
 * events into actions and draws the result; nothing here knows of either.
 */
import { clampRect, minSizeOf, openingRect } from './window-geometry';
import { cardsReducer } from './desk-cards';
import { placed, renamed } from './icon-places';
import { named, tasked, tidied, withLiveTasks } from './window-tasks';
import { sameApp, type Area, type DeskAction, type DeskState, type DeskWindow, type Rect } from './window-types';

const others = (state: DeskState, id: number): DeskWindow[] => state.windows.filter((w: DeskWindow): boolean => w.id !== id);
const find = (state: DeskState, id: number): DeskWindow | undefined => state.windows.find((w: DeskWindow): boolean => w.id === id);

/** The window in front among those shown; null when every one is minimised or none is open. */
export function frontWindow(windows: readonly DeskWindow[]): DeskWindow | null {
  for (let i: number = windows.length - 1; i >= 0; i -= 1) if (!windows[i].minimised) return windows[i];
  return null;
}

const withFront = (windows: readonly DeskWindow[], state: DeskState): DeskState => ({ ...state, windows, focused: frontWindow(windows)?.id ?? null });

/** `id` shown and on top, with the keyboard. */
function raised(state: DeskState, id: number): DeskState {
  const win: DeskWindow | undefined = find(state, id);
  if (win === undefined) return state;
  if (state.focused === id && !win.minimised && state.windows[state.windows.length - 1].id === id) return state;
  return { ...state, windows: [...others(state, id), { ...win, minimised: false }], focused: id };
}

/** `id` replaced by `change(it)`, and brought to the front. */
function changed(state: DeskState, id: number, change: (win: DeskWindow) => DeskWindow): DeskState {
  const win: DeskWindow | undefined = find(state, id);
  if (win === undefined) return state;
  return { ...state, windows: [...others(state, id), { ...change(win), minimised: false }], focused: id };
}

function cycled(state: DeskState, back: boolean): DeskState {
  const shown: DeskWindow[] = state.windows.filter((w: DeskWindow): boolean => !w.minimised);
  if (shown.length < 2) return shown.length === 1 ? raised(state, shown[0].id) : state;
  // Forward sends the front one to the back, so every window gets its turn; back undoes that.
  const hidden: DeskWindow[] = state.windows.filter((w: DeskWindow): boolean => w.minimised);
  const order: DeskWindow[] = back ? [...shown.slice(1), shown[0]] : [shown[shown.length - 1], ...shown.slice(0, -1)];
  return withFront([...hidden, ...order], state);
}

/** Every window back inside the room there is; the same desktop when none had to move. */
function fitted(state: DeskState, area: Area): DeskState {
  const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  const windows: DeskWindow[] = state.windows.map((w: DeskWindow): DeskWindow => {
    const rect: Rect = clampRect(w.rect, area, minSizeOf(w.app));
    return same(rect, w.rect) ? w : { ...w, rect };
  });
  return windows.every((w: DeskWindow, i: number): boolean => w === state.windows[i]) ? state : { ...state, windows };
}

export function deskReducer(state: DeskState, action: DeskAction, area: Area): DeskState {
  switch (action.kind) {
    case 'open': {
      const open: DeskWindow | undefined = action.reuse ? [...state.windows].reverse().find((w: DeskWindow): boolean => sameApp(w.app, action.app)) : undefined;
      if (open !== undefined) return raised(state, open.id);
      const win: DeskWindow = { id: state.nextId, app: action.app, rect: action.at === undefined ? openingRect(action.app, state.windows.length, area) : clampRect(action.at.rect, area, minSizeOf(action.app)), mode: action.at?.mode ?? 'normal', minimised: false };
      return { ...state, windows: [...state.windows, win], nextId: state.nextId + 1, focused: win.id };
    }
    case 'on-file':
      return { ...state, windows: state.windows.map((w: DeskWindow): DeskWindow => (w.id === action.id && w.app.kind === 'app' ? { ...w, app: { ...w.app, file: action.file } } : w)) };
    case 'focus':
      return raised(state, action.id);
    case 'move':
      // Taking hold of a maximised or snapped window lets go of that: it moves as itself.
      return changed(state, action.id, (w: DeskWindow): DeskWindow => ({ ...w, mode: 'normal', rect: clampRect({ ...w.rect, x: action.x, y: action.y }, area, minSizeOf(w.app)) }));
    case 'resize':
      return changed(state, action.id, (w: DeskWindow): DeskWindow => ({ ...w, mode: 'normal', rect: clampRect(action.rect, area, minSizeOf(w.app)) }));
    case 'toggle-maximise':
      return changed(state, action.id, (w: DeskWindow): DeskWindow => ({ ...w, mode: w.mode === 'maximised' ? 'normal' : 'maximised' }));
    case 'snap':
      return changed(state, action.id, (w: DeskWindow): DeskWindow => ({ ...w, mode: w.mode === action.side ? 'normal' : action.side }));
    case 'minimise': {
      if (find(state, action.id) === undefined) return state;
      return withFront(state.windows.map((w: DeskWindow): DeskWindow => (w.id === action.id ? { ...w, minimised: true } : w)), state);
    }
    case 'close':
      return withLiveTasks(withFront(others(state, action.id), state));
    case 'switch': {
      const win: DeskWindow | undefined = find(state, action.id);
      if (win === undefined) return state;
      return state.focused === action.id && !win.minimised ? deskReducer(state, { kind: 'minimise', id: action.id }, area) : raised(state, action.id);
    }
    case 'cycle':
      return cycled(state, action.back);
    case 'task':
      return tasked(state, action.id, action.to);
    case 'name-task':
      return named(state, action.task, action.name);
    case 'tidy':
      return tidied(state, area);
    case 'place-icons':
      return placed(state, action.places);
    case 'rename-icon':
      return renamed(state, action.from, action.to);
    case 'card': case 'uncard': case 'size-card': case 'file-moved':
      return cardsReducer(state, action);
    case 'background':
      return { ...state, background: action.to };
    case 'fit':
      return fitted(state, area);
  }
}
