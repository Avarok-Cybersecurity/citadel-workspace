/**
 * Whether an app's error screen offers Uninstall, and what it does: the marketplace's rule
 * (app-fault.ts `mayUninstall`) and the zone's own `Uninstall` request, so the screen grants
 * nothing the Apps section would not. Null when this member may not uninstall the install.
 */
import type { AppInstall } from 'citadel-workspace-client-ts';
import { mayUninstall } from '@/lib/citadel-apps/app-fault';
import { refusalCopy } from '@/lib/citadel-apps/refusal-copy';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import type { AppZoneEnvironment } from '../app-zone-environment';

/** Resolves with null once uninstalled, or with the refusal in words. */
export type Uninstall = (purgeStorage: boolean) => Promise<string | null>;

export function uninstallChoice(env: Pick<AppZoneEnvironment, 'me' | 'managesApps' | 'data'>, install: AppInstall): Uninstall | null {
  if (env.me === null || !mayUninstall(install.installed_by, env.me, env.managesApps === 'yes')) return null;
  return async (purgeStorage: boolean): Promise<string | null> => {
    const r: AppsResult<string> = await env.data.uninstall(install.id, purgeStorage);
    return r.ok ? null : refusalCopy(r.refusal);
  };
}
