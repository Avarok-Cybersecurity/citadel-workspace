/**
 * The zone environment of the workspace root over the contract fake of the kernel, as a
 * conversation's app tabs use it (ConversationApps.tsx reuses an environment already provided for
 * the root). No runtime: a test that runs an app gives its own.
 */
import { zoneClaims, type AppZoneEnvironment, type AppZoneRuntime } from '@/components/office/app-zone/app-zone-environment';
import { zoneDataFrom } from '@/components/office/app-zone/zone-data';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

export function rootZoneEnv(transport: AppsTransport, me: string, runtime: AppZoneRuntime | null = null): AppZoneEnvironment {
  return {
    nodeId: WORKSPACE_ROOT_ID, me, ancestors: [], mayInstall: 'yes', managesApps: 'no', runtime,
    data: zoneDataFrom(transport),
    // Nothing reloads here: a test that changes installs builds a new environment.
    reload: (): void => undefined,
    openLink: (): void => undefined, linkUrl: (): string => '', copyText: async (): Promise<void> => undefined, ...zoneClaims(),
  };
}
