/**
 * The person's own files and the desktop: which app opens one in a window here, saving it where it
 * is, and which can stand on the desktop as a card. Both are read from what an app declared and was
 * granted; neither knows any app by name.
 */
import { useMemo } from 'react';
import { surfacesOf } from '@/lib/citadel-apps/runtime/placement';
import { installedOpeners, type InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import type { FileOpener } from '@/lib/citadel-apps/openers/openers';
import { makerOf, widgetAppFor, type CreatableFile } from '@/lib/desktop/create-file';
import { cardFor, cardsOf, keptAt, MAX_CARDS } from '@/lib/desktop/desk-cards';
import type { DeskAction, DeskState, WindowApp } from '@/lib/desktop/window-types';
import { cardEntrances } from './card-entrances';
import type { DeskFolder, FilesDesk, PaneFile } from './desk-ports';

/** Whether `appId` was let save a file it is opened on: it is then opened on the file itself, not on a copy. */
export const savesBack = (installed: readonly InstalledApp[], appId: string): boolean => installed.some(({ install }: InstalledApp): boolean => install.app_id === appId && install.granted.includes('files.opened'));

/** What the app of a window is open on. */
export function paneFileOf(app: Extract<WindowApp, { kind: 'app' }>, account: bigint | null, dispatch: (action: DeskAction) => void, home: DeskFolder['at']): PaneFile | null {
  if (app.file === undefined || account === null) return null;
  return { account, path: app.file, card: false, onMoved: (from: string, to: string): void => dispatch({ kind: 'file-moved', from, to, home: home?.path ?? null }) };
}

interface FilesDeskOf {
  readonly desk: DeskState;
  readonly home: string | null;
  readonly installed: readonly InstalledApp[];
  readonly creatable: readonly CreatableFile[];
  readonly dispatch: (action: DeskAction) => void;
}

export function useFilesDesk({ desk, home, installed, creatable, dispatch }: FilesDeskOf): FilesDesk {
  return useMemo((): FilesDesk => ({
    openers: installedOpeners(installed, surfacesOf('window')).filter((o: FileOpener): boolean => savesBack(installed, o.id)),
    makerOf: (name: string): string | null => makerOf(name, creatable),
    open: (path: string, appId: string): void => dispatch({ kind: 'open', app: { kind: 'app', appId, file: path }, reuse: true }),
    cardFor: (path: string): ((from: DOMRect | null) => void) | null => {
      const key: string = keptAt(path, home);
      const appId: string | null = widgetAppFor(path.slice(path.lastIndexOf('/') + 1), creatable);
      if (appId === null || cardFor(desk, key) !== null || cardsOf(desk).length >= MAX_CARDS) return null;
      return (from: DOMRect | null): void => { cardEntrances.set(key, from); dispatch({ kind: 'card', key, appId }); };
    },
  }), [desk, home, installed, creatable, dispatch]);
}
