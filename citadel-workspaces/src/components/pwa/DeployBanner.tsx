import { useSyncExternalStore } from 'react';
import { getDeployNotice, subscribeDeployNotice, type DeployNotice } from '@/lib/pwa/deploy-notice';

/**
 * The deploy notice: a newer page build is out. One input of the update surface
 * (lib/update/update-surface.ts), which the banner stack draws as its one update row
 * (components/update/UpdateSurfaceRow.tsx); read directly only by what needs the fact itself.
 */
export function useDeployNotice(): DeployNotice | null {
  return useSyncExternalStore(subscribeDeployNotice, getDeployNotice);
}
