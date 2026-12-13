/**
 * The side-panel and top-bar apps of a place, from the installs reaching it: each app's manifest
 * read through the page's zone data (its listing, read once per page), and the panel's state for
 * this visit.
 */
import { useContext, useEffect, useMemo, useReducer, useState } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import { onSurface, panelApp, panelReducer, PANEL_START, type PanelEvent, type PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';

export interface PlaceSurfaces {
  panel: readonly PlacedApp[];
  topBar: readonly PlacedApp[];
  /** The app the side panel holds; null when it is not shown. */
  showing: PlacedApp | null;
  collapsed: boolean;
  dispatch: (event: PanelEvent) => void;
}

export function usePlaceSurfaces(installs: readonly AppInstall[], chosen: SurfaceChoices): PlaceSurfaces {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const [placed, setPlaced] = useState<readonly PlacedApp[]>([]);
  const [state, dispatch] = useReducer(panelReducer, PANEL_START);
  const key: string = installs.map((i: AppInstall) => i.id).join('\n');
  useEffect(() => {
    if (env === null || installs.length === 0) { setPlaced([]); return undefined; }
    let live: boolean = true;
    void Promise.all(installs.map(async (install: AppInstall): Promise<PlacedApp | null> => {
      const r: AppsResult<ListedApp> = await env.data.listing(install.app_id);
      return r.ok ? { install, manifest: r.value.manifest } : null;
    })).then((all: (PlacedApp | null)[]): void => { if (live) setPlaced(all.filter((a: PlacedApp | null): a is PlacedApp => a !== null)); });
    return (): void => { live = false; };
    // The installs are compared by id: a new array of the same installs reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env, key]);
  return useMemo((): PlaceSurfaces => {
    const panel: PlacedApp[] = onSurface(placed, chosen, 'side_panel');
    const topBar: PlacedApp[] = onSurface(placed, chosen, 'top_bar');
    return { panel, topBar, showing: panelApp(state, panel, topBar), collapsed: state.collapsed, dispatch };
  }, [placed, chosen, state]);
}
