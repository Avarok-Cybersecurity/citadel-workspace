/**
 * What a space's desktop can open, as it is shown: the desktop's own two (Files, Apps) and every
 * app that reaches this person here, each with its listing's name and icon once that is read
 * (until then, a name read from its id, and its mark). An app that no longer reaches the space
 * keeps a name, so a window left open on it can still say what it was. Which apps open here at
 * all is read from their declared surfaces (lib/desktop/app-placement.ts): one that fills no pane
 * is not listed.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { InstalledApp } from '@/lib/citadel-apps/openers/installed-openers';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { labelFromAppId } from '@/components/office/tabs/use-app-tab-names';
import type { WindowApp } from '@/lib/desktop/window-types';
import { deskPlacementOf } from '@/lib/desktop/app-placement';
import { ABOUT_ENTRY, FILES_ENTRY, LAUNCHER_ENTRY, TASK_MANAGER_ENTRY, type DeskEntry } from './desk-entries';

export interface DeskEntries {
  /** The apps that reach this space, in name order. */
  readonly apps: readonly DeskEntry[];
  readonly entryFor: (app: WindowApp) => DeskEntry;
  /** The installs that reach this space, each with its app's listing: the ones whose listing is read. */
  readonly installed: readonly InstalledApp[];
}

const opensHere = (app: ListedApp): boolean => deskPlacementOf(app.manifest.surfaces).kind === 'window';

export function useDeskEntries(reaching: readonly AppInstall[], also: readonly string[]): DeskEntries {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const [listed, setListed] = useState<ReadonlyMap<string, ListedApp>>(new Map());
  const here: string[] = useMemo((): string[] => [...new Set(reaching.map((i: AppInstall): string => i.app_id))].sort(), [reaching]);
  const wanted: string = [...new Set([...here, ...also])].sort().join('\n');
  useEffect((): (() => void) | undefined => {
    if (env === null || wanted === '') return undefined;
    let live: boolean = true;
    wanted.split('\n').forEach((appId: string): void => {
      void env.data.listing(appId).then((r: AppsResult<ListedApp>): void => {
        if (live && r.ok) setListed((prev: ReadonlyMap<string, ListedApp>): ReadonlyMap<string, ListedApp> => new Map(prev).set(appId, r.value));
      });
    });
    return (): void => { live = false; };
  }, [env, wanted]);

  return useMemo((): DeskEntries => {
    const entryFor = (app: WindowApp): DeskEntry => {
      if (app.kind === 'files') return FILES_ENTRY;
      if (app.kind === 'launcher') return LAUNCHER_ENTRY;
      if (app.kind === 'about') return ABOUT_ENTRY;
      if (app.kind === 'task-manager') return TASK_MANAGER_ENTRY;
      const known: ListedApp | undefined = listed.get(app.appId);
      // A window on a file is called what the file is.
      return { app, name: app.file?.slice(app.file.lastIndexOf('/') + 1) ?? known?.manifest.name ?? labelFromAppId(app.appId), icon: known?.manifest.icon ?? null };
    };
    // An app whose listing is not read yet is listed: most open here, and a tile that goes is better than one that arrives late.
    const apps: DeskEntry[] = here.filter((appId: string): boolean => { const app: ListedApp | undefined = listed.get(appId); return app === undefined || opensHere(app); }).map((appId: string): DeskEntry => entryFor({ kind: 'app', appId })).sort((a: DeskEntry, b: DeskEntry): number => a.name.localeCompare(b.name));
    const installed: InstalledApp[] = reaching.flatMap((install: AppInstall): InstalledApp[] => { const app: ListedApp | undefined = listed.get(install.app_id); return app === undefined ? [] : [{ install, app }]; });
    return { apps, entryFor, installed };
  }, [here, listed, reaching]);
}
