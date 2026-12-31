/** What runs with a place's apps runs in that place's zone environment, whichever page it is drawn on: its rights are that place's. */
import { useContext, useEffect, type ReactNode } from 'react';
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import { AppZonePage } from '@/components/office/app-zone/AppZonePage';
import { pageZoneRuntime } from '@/components/office/app-zone/lazy-runtime';
import { useInstallsHere } from '@/components/office/tabs/use-installs-here';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';

export interface DeskSpaceProps { readonly nodeId: string; /** Told what is installed there. */ readonly onHere: ((nodeId: string, here: InstallsHere) => void) | null; readonly children: ReactNode }

function Told({ nodeId, onHere }: { nodeId: string; onHere: (nodeId: string, here: InstallsHere) => void }): null {
  const here: InstallsHere = useInstallsHere(useContext(AppZoneContext));
  useEffect((): void => onHere(nodeId, here), [nodeId, here.kind, onHere]); // eslint-disable-line react-hooks/exhaustive-deps -- a new object every render; what matters is that it became known
  return null;
}

export function DeskSpace({ nodeId, onHere, children }: DeskSpaceProps): JSX.Element {
  const around: string | undefined = useContext(AppZoneContext)?.nodeId;
  const inside: ReactNode = <>{onHere !== null && <Told nodeId={nodeId} onHere={onHere} />}{children}</>;
  return around === nodeId ? <>{inside}</> : <AppZonePage nodeId={nodeId} runtime={pageZoneRuntime}>{inside}</AppZonePage>;
}
