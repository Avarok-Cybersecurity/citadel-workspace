/**
 * What a space's desktop can open, as it is shown: the desktop's own two (Files, Apps) and every
 * app that reaches this person here, each with its listing's name and icon once that is read
 * (until then, a name read from its id, and its mark). An app that no longer reaches the space
 * keeps a name, so a window left open on it can still say what it was. Which apps open here at
 * all is read from their declared surfaces (lib/desktop/app-placement.ts): one that fills no pane
 * is not listed.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import type { AppIcon, AppInstall } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { labelFromAppId } from '@/components/office/tabs/use-app-tab-names';
import type { WindowApp } from '@/lib/desktop/window-types';
import { deskPlacementOf } from '@/lib/desktop/app-placement';
import { ABOUT_ENTRY, FILES_ENTRY, LAUNCHER_ENTRY, type DeskEntry } from './desk-entries';

export interface DeskEntries {
  /** The apps that reach this space, in name order. */
  readonly apps: readonly DeskEntry[];
  readonly entryFor: (app: WindowApp) => DeskEntry;
}

interface Listed { readonly name: string; readonly icon: AppIcon | null; readonly opens: boolean }

export function useDeskEntries(reaching: readonly AppInstall[], also: readonly string[]): DeskEntries {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const [listed, setListed] = useState<ReadonlyMap<string, Listed>>(new Map());
  const here: string[] = useMemo((): string[] => [...new Set(reaching.map((i: AppInstall): string => i.app_id))].sort(), [reaching]);
  const wanted: string = [...new Set([...here, ...also])].sort().join('\n');
  useEffect((): (() => void) | undefined => {
    if (env === null || wanted === '') return undefined;
    let live: boolean = true;
    wanted.split('\n').forEach((appId: string): void => {
      void env.data.listing(appId).then((r: AppsResult<ListedApp>): void => {
        if (live && r.ok) setListed((prev: ReadonlyMap<string, Listed>): ReadonlyMap<string, Listed> => new Map(prev).set(appId, { name: r.value.manifest.name, icon: r.value.manifest.icon ?? null, opens: deskPlacementOf(r.value.manifest.surfaces).kind === 'window' }));
      });
    });
    return (): void => { live = false; };
  }, [env, wanted]);

  return useMemo((): DeskEntries => {
    const entryFor = (app: WindowApp): DeskEntry => {
      if (app.kind === 'files') return FILES_ENTRY;
      if (app.kind === 'launcher') return LAUNCHER_ENTRY;
      if (app.kind === 'about') return ABOUT_ENTRY;
      const known: Listed | undefined = listed.get(app.appId);
      return { app, name: known?.name ?? labelFromAppId(app.appId), icon: known?.icon ?? null };
    };
    // An app whose listing is not read yet is listed: most open here, and a tile that goes is better than one that arrives late.
    const apps: DeskEntry[] = here.filter((appId: string): boolean => listed.get(appId)?.opens !== false).map((appId: string): DeskEntry => entryFor({ kind: 'app', appId })).sort((a: DeskEntry, b: DeskEntry): number => a.name.localeCompare(b.name));
    return { apps, entryFor };
  }, [here, listed]);
}
