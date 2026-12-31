/**
 * The files on a desktop, wired: which folder they are in, what can be made there, and what opens
 * one. The folder is the person's own (desk-files.ts says where) and is made with the first thing
 * put in it; once it is there this desktop remembers it, so a space given another name keeps its
 * files. A file opens in the installed app that opens it in a window (on the file itself where the
 * app was let save it, use-files-desk.ts; else handed a copy to read); every other, and every folder,
 * in the Files window, whose own rules say what opens it.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { pageOpenedFiles } from '@/lib/citadel-apps/runtime/page-opened-files';
import { surfacesOf } from '@/lib/citadel-apps/runtime/placement';
import { useDisabledForMe } from '@/lib/citadel-apps/disabled-for-me';
import { BUILT_IN_OPENERS } from '@/lib/citadel-apps/openers/built-in-openers';
import { installedOpeners, type InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import { deviceLastChoices } from '@/lib/citadel-apps/openers/last-choice';
import { openInInstalled } from '@/lib/citadel-apps/openers/open-installed';
import { openersFor, type FileOpener } from '@/lib/citadel-apps/openers/openers';
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import { creatableFiles, makerOf, type CreatableFile } from '@/lib/desktop/create-file';
import { homeFor, type FolderItem } from '@/lib/desktop/desk-files';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { DeskAction } from '@/lib/desktop/window-types';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { DeskFolder, DeskPorts } from './desk-ports';
import type { FilesAsk } from './FilesWindow';
import { savesBack } from './use-files-desk';
import type { Desk } from './use-desks';

interface FilesOf {
  readonly ports: DeskPorts;
  readonly account: bigint | null;
  readonly here: InstallsHere;
  readonly path: readonly MapStep[];
  readonly desk: Desk;
  readonly installed: readonly InstalledApp[];
  readonly dispatch: (action: DeskAction) => void;
  readonly askFiles: (to: FilesAsk['to']) => void;
}
export interface DeskFiles {
  readonly folder: DeskFolder;
  readonly creatable: readonly CreatableFile[];
  /** Opens a file or folder; a file in `appId` when one is named. */
  readonly open: (item: FolderItem, appId: string | null) => void;
}

const NOTHING: readonly CreatableFile[] = [];

/** Where the files of `desk` are: the folder it remembers, or the one it is named for at `path`; null until what was kept is read. */
export const homeOn = (desk: Pick<Desk, 'loaded' | 'memory'>, path: readonly MapStep[]): string | null => (desk.loaded ? desk.memory.home ?? homeFor(path) : null);

/** What the apps of a place create there, for this person. */
export function useCreatable(here: InstallsHere, installed: readonly InstalledApp[]): readonly CreatableFile[] {
  const disabledForMe: ReadonlySet<string> = useDisabledForMe();
  return useMemo((): readonly CreatableFile[] => (here.kind === 'unknown' ? NOTHING : creatableFiles(installed, { me: here.me, nodeId: here.nodeId, ancestors: here.ancestors, chosen: here.chosen, disabledForMe })), [here, installed, disabledForMe]);
}

export function useDeskFiles({ ports, account, here, path, desk, installed, dispatch, askFiles }: FilesOf): DeskFiles {
  const kept: string | null = desk.memory.home;
  const home: string | null = homeOn(desk, path);
  const folder: DeskFolder = ports.useFolder(account, home);
  const { setHome } = desk;
  useEffect((): void => { if (folder.exists && home !== null && kept === null) setHome(home); }, [folder.exists, home, kept, setHome]);

  const creatable: readonly CreatableFile[] = useCreatable(here, installed);

  const { read } = folder;
  const openIn: (app: Extract<FileOpener, { kind: 'installed' }>, item: FolderItem) => void = useCallback((app: Extract<FileOpener, { kind: 'installed' }>, item: FolderItem): void => {
    if (savesBack(installed, app.id)) { dispatch({ kind: 'open', app: { kind: 'app', appId: app.id, file: item.path }, reuse: true }); return; }
    const refused = (why: string): void => recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { openIn(app, item); } }), { title: `“${item.name}” was not opened`, description: why });
    openInInstalled(app, { name: item.name, mime: '' }, (): Promise<Uint8Array> => read(item), {
      inbox: pageOpenedFiles,
      go: (): void => dispatch({ kind: 'open', app: { kind: 'app', appId: app.id }, reuse: true }),
      // Its window is on this desktop, so whichever space the app was installed for, there is somewhere to show it.
      fallbackNode: '',
    }).then((why: string | null): void => { if (why !== null) refused(why); }).catch((error: unknown): void => refused(error instanceof Error ? error.message : String(error)));
  }, [read, dispatch, installed]);
  const open: DeskFiles['open'] = useCallback((item: FolderItem, appId: string | null): void => {
    const opener: FileOpener | undefined = item.kind === 'folder' ? undefined : openersFor(item.name, [...BUILT_IN_OPENERS, ...installedOpeners(installed, surfacesOf('window'))], appId ?? deviceLastChoices.of(extensionOf(item.name)) ?? makerOf(item.name, creatable)).apps[0];
    if (opener === undefined || opener.kind === 'page') askFiles({ kind: 'target', target: { storage: { kind: 'server' }, path: item.path, item: null, via: null } });
    else openIn(opener, item);
  }, [installed, openIn, askFiles, creatable]);

  return { folder, creatable, open };
}
