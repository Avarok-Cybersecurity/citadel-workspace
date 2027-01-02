/**
 * A space's desktop, as plain data: the windows a person has open on it, back to front, where its
 * icons stand and what is behind them. What a window shows is named, never held: the launcher, the
 * file browser, or an app that reaches the space. No I/O and no DOM here; window-reducer.ts changes
 * it, by a `DeskAction` and nothing else, and the shell draws it. So a desktop is this document and
 * the actions since, whoever holds it.
 *
 * Whose it is: one person's. A space has no desktop of its own yet, and nothing here is sent to
 * anyone. What a person's desktop holds that is not part of it (what they opened lately, their
 * folders) is kept beside it (desk-memory.ts), never in it. An icon's key can be a file's name.
 */
import type { CardAction, DeskCard } from './desk-cards';

export type WindowApp =
  | { readonly kind: 'launcher' }
  | { readonly kind: 'files' }
  | { readonly kind: 'about' }
  | { readonly kind: 'task-manager' }
  /** `file`: the file of the person's own storage it is open on, by its path. */
  | { readonly kind: 'app'; readonly appId: string; readonly file?: string };

export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** The room windows have, in CSS px: whatever the look's shell leaves them. */
export interface Area { readonly w: number; readonly h: number }

/** Where a window is drawn: its own rect, the whole area, or one half of it. */
export type WindowMode = 'normal' | 'maximised' | 'left' | 'right';
export type Side = 'left' | 'right';

export interface DeskWindow {
  readonly id: number;
  readonly app: WindowApp;
  /** Its rect while `normal`, kept through maximise and snap so it can come back. */
  readonly rect: Rect;
  readonly mode: WindowMode;
  readonly minimised: boolean;
  /** The task it was put in (window-tasks.ts); absent for a window in none. */
  readonly task?: number;
}

/** A job a person groups windows under. Theirs alone, like the rest of the desktop. */
export interface DeskTask { readonly id: number; readonly name: string }

/** One place of the icon grid: its column and row, from the top left. */
export interface Cell { readonly c: number; readonly r: number }
/** Where someone put an icon. A wish: what is shown is worked out from these and the room there is (icon-grid.ts). */
export interface IconPlace { readonly key: string; readonly cell: Cell }
/** What is behind the icons: one of the drawn ones, or the person's own picture, which is kept beside the desktop. */
export type BackgroundId = 'bands' | 'slate' | 'contours' | 'grid' | 'dawn' | 'paper' | 'picture';
export interface DeskBackground { readonly id: BackgroundId; /** Shaded, so what stands on it is easier to read. */ readonly calm: boolean }

export interface DeskState {
  /** Back to front: the last one not minimised is in front. */
  readonly windows: readonly DeskWindow[];
  readonly nextId: number;
  /** The window with the keyboard; null when none is shown. */
  readonly focused: number | null;
  /** In the order they were made; one with no window left is gone. */
  readonly tasks: readonly DeskTask[];
  /** The one placed last first: it keeps its place when two want the same one. */
  readonly icons: readonly IconPlace[];
  /** null: the ground as the look draws it. */
  readonly background: DeskBackground | null;
  /** The files shown as cards in place of their icons (desk-cards.ts); none when absent. */
  readonly cards?: readonly DeskCard[];
}

export const EMPTY_DESK: DeskState = { windows: [], nextId: 1, focused: null, tasks: [], icons: [], background: null };

export type DeskAction =
  /** A new window, or with `reuse` the front one already showing this app. */
  | { readonly kind: 'open'; readonly app: WindowApp; readonly reuse: boolean; /** Where a new one stands; where there is room when absent. */ readonly at?: Pick<DeskWindow, 'rect' | 'mode'> }
  /** What is in the window is this file from now on. */
  | { readonly kind: 'on-file'; readonly id: number; readonly file: string }
  | { readonly kind: 'focus'; readonly id: number }
  | { readonly kind: 'move'; readonly id: number; readonly x: number; readonly y: number }
  | { readonly kind: 'resize'; readonly id: number; readonly rect: Rect }
  | { readonly kind: 'minimise'; readonly id: number }
  | { readonly kind: 'toggle-maximise'; readonly id: number }
  | { readonly kind: 'snap'; readonly id: number; readonly side: Side }
  | { readonly kind: 'close'; readonly id: number }
  /** A press on the window's entry in a switcher: in front goes away, anything else comes to the front. */
  | { readonly kind: 'switch'; readonly id: number }
  /** The next (or previous) window comes to the front. */
  | { readonly kind: 'cycle'; readonly back: boolean }
  /** The window joins a task, starts a new one, or (null) leaves the one it is in. */
  | { readonly kind: 'task'; readonly id: number; readonly to: number | 'new' | null }
  | { readonly kind: 'name-task'; readonly task: number; readonly name: string }
  /** Every shown window laid side by side. */
  | { readonly kind: 'tidy' }
  | { readonly kind: 'place-icons'; readonly places: readonly IconPlace[] }
  /** What an icon stands for has another name: its place is the same. */
  | { readonly kind: 'rename-icon'; readonly from: string; readonly to: string }
  | CardAction
  | { readonly kind: 'background'; readonly to: DeskBackground | null }
  /** The area changed: every window is brought back within it. */
  | { readonly kind: 'fit' };

/** What every way to the About page dispatches: a menu's row, a press on the version. */
export const openAbout: DeskAction = { kind: 'open', app: { kind: 'about' }, reuse: true };
export const openTaskManager: DeskAction = { kind: 'open', app: { kind: 'task-manager' }, reuse: true };

export const sameApp = (a: WindowApp, b: WindowApp): boolean => a.kind === b.kind && (a.kind !== 'app' || (b.kind === 'app' && a.appId === b.appId && a.file === b.file));
/** A name for an app that is the same wherever it is written: recents and React keys. */
export const appKey = (app: WindowApp): string => (app.kind === 'app' ? `app:${app.appId}${app.file === undefined ? '' : `:${app.file}`}` : app.kind);
