/**
 * A space's desktop, as plain data: the windows a person has open on it, back to front. What a
 * window shows is named, never held: the launcher, the file browser, or an app that reaches the
 * space. No I/O and no DOM here; window-reducer.ts changes it and the shell draws it.
 */
export type WindowApp =
  | { readonly kind: 'launcher' }
  | { readonly kind: 'files' }
  | { readonly kind: 'about' }
  | { readonly kind: 'app'; readonly appId: string };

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

export interface DeskState {
  /** Back to front: the last one not minimised is in front. */
  readonly windows: readonly DeskWindow[];
  readonly nextId: number;
  /** The window with the keyboard; null when none is shown. */
  readonly focused: number | null;
  /** In the order they were made; one with no window left is gone. */
  readonly tasks: readonly DeskTask[];
}

export const EMPTY_DESK: DeskState = { windows: [], nextId: 1, focused: null, tasks: [] };

export type DeskAction =
  /** A new window, or with `reuse` the front one already showing this app. */
  | { readonly kind: 'open'; readonly app: WindowApp; readonly reuse: boolean }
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
  /** The area changed: every window is brought back within it. */
  | { readonly kind: 'fit' };

/** What every way to the About page dispatches: a menu's row, a press on the version. */
export const openAbout: DeskAction = { kind: 'open', app: { kind: 'about' }, reuse: true };

export const sameApp = (a: WindowApp, b: WindowApp): boolean => a.kind === b.kind && (a.kind !== 'app' || (b.kind === 'app' && a.appId === b.appId));
/** A name for an app that is the same wherever it is written: recents and React keys. */
export const appKey = (app: WindowApp): string => (app.kind === 'app' ? `app:${app.appId}` : app.kind);
