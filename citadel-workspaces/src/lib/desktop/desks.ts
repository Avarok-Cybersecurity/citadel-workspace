/**
 * Several desktops and what is on them, as one state: every change that touches more than one of
 * them (going to another, taking a window along, starting, closing, bringing back) as a pure
 * function. What happens on one desktop is the window manager's (window-reducer.ts), called from here.
 */
import { withOpened, type DeskMemory } from './desk-memory';
import { isBare } from './desk-things';
import { clampRect, minSizeOf } from './window-geometry';
import { deskReducer, frontWindow } from './window-reducer';
import { EMPTY_DESK, type Area, type DeskAction, type DeskState, type DeskWindow, type Rect, type WindowMode } from './window-types';
import { added, deskOf, entered, gone, neighbour, openedFrom, restored, settled, sharedAs, slotOf, without, type Beside, type ShareMode, type Strip, type StripDesk } from './strip';

export const NO_MEMORY: DeskMemory = { desk: EMPTY_DESK, recents: [], folder: null, home: null };

export interface Desks {
  readonly strip: Strip;
  /** What is on each desktop whose memory has been read. */
  readonly on: ReadonlyMap<string, DeskMemory>;
  /** A window that came from another desktop keeps the key it was first drawn under, so it is moved and never made again. */
  readonly keys: ReadonlyMap<string, string>;
}
export interface WindowAt { readonly desk: string; readonly id: number }
interface Place { readonly id: string; readonly name: string }

export type DesksAction =
  | { readonly kind: 'on'; readonly desk: string; readonly action: DeskAction; readonly at: number }
  | { readonly kind: 'remember'; readonly desk: string; readonly change: Partial<Pick<DeskMemory, 'folder' | 'home'>> }
  | { readonly kind: 'opened-from'; readonly page: Place }
  /** The passing desktops that were left empty go: after they are out of sight. */
  | { readonly kind: 'sweep' }
  | { readonly kind: 'go'; readonly to: string }
  | { readonly kind: 'enter'; readonly place: Place }
  | { readonly kind: 'new'; readonly side: Beside; readonly temporary: boolean }
  /** To the desktop on that side, or, with `make`, a new one there. */
  | { readonly kind: 'step'; readonly side: Beside; readonly make: boolean }
  /** A window put on another desktop, shown as `mode` at `rect`. */
  | { readonly kind: 'carry'; readonly window: WindowAt; readonly to: string; readonly rect: Rect; readonly mode: WindowMode }
  /** The window and the person to the desktop on that side, made when there is none. */
  | { readonly kind: 'take'; readonly window: WindowAt; readonly side: Beside; readonly rect: Rect; readonly mode: WindowMode }
  | { readonly kind: 'share'; readonly desk: string; readonly as: ShareMode }
  /** Leaves the strip; what was on it stays kept. */
  | { readonly kind: 'close'; readonly desk: string }
  | { readonly kind: 'reopen'; readonly desk: StripDesk; readonly slot: number };

export const frameKey = (state: Desks, at: WindowAt): string => state.keys.get(`${at.desk}#${at.id}`) ?? `${at.desk}#${at.id}`;
export const memoryOn = (state: Desks, id: string): DeskMemory => state.on.get(id) ?? NO_MEMORY;
export const windowAt = (state: Desks, at: WindowAt): DeskWindow | null => memoryOn(state, at.desk).desk.windows.find((w: DeskWindow): boolean => w.id === at.id) ?? null;

const kept = (state: Desks, id: string, memory: DeskMemory): Desks => ({ ...state, on: new Map(state.on).set(id, memory) });

/** A passing desktop with something on it stays. */
const stays = (state: Desks, id: string): Desks => (isBare(memoryOn(state, id)) ? state : { ...state, strip: settled(state.strip, id) });

/** A file that went somewhere else went for every desktop that shows it; each knows it by its own folder. */
function fileMoved(state: Desks, desk: string, action: Extract<DeskAction, { kind: 'file-moved' }>, area: Area): Desks {
  const told: [string, DeskMemory][] = [...state.on].map(([id, memory]: [string, DeskMemory]): [string, DeskMemory] => {
    const now: DeskState = deskReducer(memory.desk, id === desk ? action : { ...action, home: memory.home }, area);
    return [id, now === memory.desk ? memory : { ...memory, desk: now }];
  });
  return told.every(([id, memory]: [string, DeskMemory]): boolean => memory === state.on.get(id)) ? state : { ...state, on: new Map(told) };
}

const moved = (state: Desks, strip: Strip): Desks => (strip === state.strip ? state : { ...state, strip });

/** Without the passing desktops nobody is on and nothing is on. */
function swept(state: Desks): Desks {
  const idle: StripDesk[] = state.strip.desks.filter((d: StripDesk): boolean => d.temporary && d.id !== state.strip.current && isBare(memoryOn(state, d.id)));
  return moved(state, idle.reduce((strip: Strip, d: StripDesk): Strip => without(strip, d.id), state.strip));
}

function carried(state: Desks, { window: from, to, rect, mode }: Extract<DesksAction, { kind: 'carry' }>, area: Area): Desks {
  const win: DeskWindow | null = windowAt(state, from);
  if (win === null || deskOf(state.strip, to) === null) return state;
  const source: DeskMemory = memoryOn(state, from.desk);
  const target: DeskMemory = memoryOn(state, to);
  const same: boolean = from.desk === to;
  const id: number = same ? win.id : target.desk.nextId;
  const { task: _task, ...plain } = win;
  const placed: DeskWindow = { ...(same ? win : plain), id, rect: clampRect(rect, area, minSizeOf(win.app)), mode, minimised: false };
  const rest = (desk: DeskState): DeskWindow[] => desk.windows.filter((w: DeskWindow): boolean => !same || w.id !== win.id);
  const taken: Desks = same ? state : kept(state, from.desk, { ...source, desk: deskReducer(source.desk, { kind: 'close', id: win.id }, area) });
  // The Files window is where it was, whichever desktop it is on.
  const folder: DeskMemory['folder'] = win.app.kind === 'files' ? source.folder : target.folder;
  const put: Desks = kept(taken, to, { ...target, folder, desk: { ...target.desk, windows: [...rest(target.desk), placed], nextId: Math.max(target.desk.nextId, id + 1), focused: id } });
  return { ...put, keys: same ? put.keys : new Map(put.keys).set(`${to}#${id}`, frameKey(state, from)), strip: settled(put.strip, to) };
}

export function desksReducer(state: Desks, action: DesksAction, area: Area): Desks {
  switch (action.kind) {
    case 'on': {
      if (action.action.kind === 'file-moved') return fileMoved(state, action.desk, action.action, area);
      const was: DeskMemory = memoryOn(state, action.desk);
      const desk: DeskState = deskReducer(was.desk, action.action, area);
      const recents: DeskMemory['recents'] = action.action.kind === 'open' ? withOpened(was.recents, action.action.app, action.at) : was.recents;
      if (desk === was.desk && recents === was.recents) return state;
      return stays(kept(state, action.desk, { ...was, desk, recents }), action.desk);
    }
    case 'remember': return stays(kept(state, action.desk, { ...memoryOn(state, action.desk), ...action.change }), action.desk);
    case 'opened-from': return moved(state, openedFrom(swept(state).strip, action.page));
    case 'sweep': return swept(state);
    case 'go': return moved(state, gone(state.strip, action.to));
    case 'enter': return moved(state, entered(state.strip, action.place));
    case 'new': {
      const made: ReturnType<typeof added> = added(state.strip, action.side, action.temporary);
      return made.id === null ? state : moved(state, gone(made.strip, made.id));
    }
    case 'step': {
      const beside: StripDesk | null = neighbour(state.strip, action.side);
      if (beside !== null) return moved(state, gone(state.strip, beside.id));
      return action.make ? desksReducer(state, { kind: 'new', side: action.side, temporary: true }, area) : state;
    }
    case 'carry': return carried(state, action, area);
    case 'take': {
      const there: Desks = desksReducer(state, { kind: 'step', side: action.side, make: true }, area);
      const to: string | null = there.strip.current;
      return to === null || to === state.strip.current ? state : carried(there, { kind: 'carry', window: action.window, to, rect: action.rect, mode: action.mode }, area);
    }
    case 'share': return moved(state, sharedAs(state.strip, action.desk, action.as));
    case 'close': return state.strip.desks.length < 2 ? state : { ...state, strip: without(state.strip, action.desk) };
    case 'reopen': return { ...state, strip: restored(state.strip, action.desk, action.slot) };
  }
}

/** The window the person would take along: the front one of the desktop they are on. */
export function frontAt(state: Desks): WindowAt | null {
  const id: string | null = state.strip.current;
  const front: DeskWindow | null = id === null ? null : frontWindow(memoryOn(state, id).desk.windows);
  return id === null || front === null ? null : { desk: id, id: front.id };
}

export interface DrawnWindow { readonly key: string; readonly desk: string; readonly slot: number; readonly win: DeskWindow; /** Its place in its desktop's stack. */ readonly z: number }
/** Every window of the desktops in `shown`, in one list. */
export const drawnWindows = (state: Desks, shown: ReadonlySet<string>): DrawnWindow[] => state.strip.desks.filter((d: StripDesk): boolean => shown.has(d.id)).flatMap((d: StripDesk): DrawnWindow[] =>
  memoryOn(state, d.id).desk.windows.map((win: DeskWindow, z: number): DrawnWindow => ({ key: frameKey(state, { desk: d.id, id: win.id }), desk: d.id, slot: slotOf(state.strip, d.id), win, z })));
