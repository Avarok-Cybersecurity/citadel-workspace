/**
 * A conversation with its app side panel (PlaceWithPanel): the apps installed into this chat, or
 * just for this member in the Scratchpad, whose installers kept `side_panel` on. Top-bar buttons
 * are a space's (TopBarApps); a conversation's header has none yet, so its consent offers none.
 */
import { useContext, type ReactNode } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { installsIn, type ConversationPlace } from '@/lib/citadel-apps/placement';
import type { PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { useInstallsHere } from '@/components/office/tabs/use-installs-here';
import { usePlaceSurfaces, type PlaceSurfaces } from '../surfaces/use-place-surfaces';
import { PlaceWithPanel } from '../surfaces/PlaceWithPanel';
import { ConversationAppPane } from './ConversationAppPane';

const NO_INSTALLS: readonly AppInstall[] = [];
const NO_CHOICES: SurfaceChoices = new Map();

export function ConversationWithPanel({ place, children }: { place: ConversationPlace | null; children: ReactNode }): JSX.Element {
  const env: AppZoneEnvironment | null = useContext(AppZoneContext);
  const here: InstallsHere = useInstallsHere(place === null ? null : env);
  const installs: readonly AppInstall[] = place === null || here.kind === 'unknown' ? NO_INSTALLS : installsIn(here.installs, place, here.me);
  const surfaces: PlaceSurfaces = usePlaceSurfaces(installs, here.kind === 'known' ? here.chosen : NO_CHOICES);
  if (place === null) return <>{children}</>;
  return (
    <PlaceWithPanel surfaces={surfaces} renderApp={(app: PlacedApp): ReactNode => <ConversationAppPane appId={app.manifest.id} place={place} tabId={`panel:${app.manifest.id}`} />}>
      {children}
    </PlaceWithPanel>
  );
}
