/**
 * The grant the file manager hands an app with the file it opens (lib/recent-files/app-open-reports.ts).
 *
 * `openId` is the address's history entry: clicking a file, following a link to it and going Back
 * to it are each an entry of their own, while a re-render, a StrictMode double render or the file
 * manager remounting after a reconnect stay on the same one, so they get the same grant back and
 * the app's report of it counts once.
 */
import { useMemo } from 'react';
import type { StorageRef } from '@/lib/file-manager-location';
import type { OpenGrants, OpenReport } from '@/lib/recent-files/app-open-reports';
import { recentTargetOf } from '@/lib/recent-files/recent-file-location';
import type { RecentTarget } from '@/lib/recent-files/recent-file';

export interface OpenedHere {
  readonly account: bigint | null;
  readonly storage: StorageRef;
  readonly path: string;
  readonly name: string;
  /** How the file manager names the peer whose storage it is; null for the server. */
  readonly peerName: string | null;
  readonly openId: string;
}

export function useOpenReport(grants: OpenGrants, appId: string, { account, storage, path, name, peerName, openId }: OpenedHere): OpenReport | null {
  return useMemo((): OpenReport | null => {
    const target: RecentTarget | null = recentTargetOf(storage);
    if (account === null || target === null) return null;
    const named: string | null = target.kind === 'peer' ? peerName : null;
    return { grant: grants.grant(appId, { account, target, path, name, peerName: named }, openId), tell: grants.channelFor(appId) };
  }, [grants, appId, account, storage, path, name, peerName, openId]);
}
