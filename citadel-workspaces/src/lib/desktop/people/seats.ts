/**
 * Which windows a person may be seen in, and whether anything is said at all. The one place where it
 * is decided what leaves this client; everything not named here stays.
 *
 * A window is one others can be in only when it is the same thing for all of them: an app, by
 * itself, in a place, from an install that reaches everyone who can open that place. So these are
 * never said: the launcher, the file browser, About, and an app open on a file of the person's own
 * storage (nobody else can open that file, and its name is theirs); an app installed for some of the
 * people here only; and anything on a private desktop, or on one that is not shared.
 */
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';
import { sharedPlace, type StripDesk } from '../strip';
import type { DeskWindow, WindowApp } from '../window-types';

/** Whether everyone who may open `place` has this install listed to them already. `ancestors`: nearest first. */
export function reachesThePlace(scope: InstallScope, place: string, ancestors: readonly string[]): boolean {
  if (scope === 'Workspace') return true;
  if ('Node' in scope) return scope.Node === place;
  return 'NodeTree' in scope && (scope.NodeTree === place || ancestors.includes(scope.NodeTree));
}

/** The install a window is known by to everyone in the place; null for a window that is nobody else's business. */
export function seatOf(app: WindowApp, installOf: (appId: string) => AppInstall | null, place: string, ancestors: readonly string[]): string | null {
  if (app.kind !== 'app' || app.file !== undefined) return null;
  const install: AppInstall | null = installOf(app.appId);
  return install !== null && reachesThePlace(install.scope, place, ancestors) ? install.id : null;
}

/** One window of a shared desktop that others can be in too. */
export interface SharedWindow {
  /** The window's own key, wherever it is taken (desks.ts `frameKey`). */
  readonly key: string;
  readonly place: string;
  readonly install: string;
  /** The person has it before them: on the desktop they are on, and not put away. */
  readonly here: boolean;
}

export interface SharedAsked {
  readonly desk: StripDesk;
  readonly windows: readonly { readonly key: string; readonly win: DeskWindow }[];
  /** The desktop the person is on. */
  readonly current: boolean;
  readonly installOf: (appId: string) => AppInstall | null;
  readonly ancestors: readonly string[];
}

export function sharedWindows({ desk, windows, current, installOf, ancestors }: SharedAsked): readonly SharedWindow[] {
  const place: string | null = sharedPlace(desk);
  if (place === null) return [];
  return windows.flatMap(({ key, win }): SharedWindow[] => {
    const install: string | null = seatOf(win.app, installOf, place, ancestors);
    return install === null ? [] : [{ key, place, install, here: current && !win.minimised }];
  });
}
