/**
 * The zone environment a conversation's app tabs run in: the workspace's apps data, its runtime and
 * who is signed in, as a space provides its own (AppZonePage). A conversation is a small space off
 * the tree, so its environment is the workspace root's; its installs are found by the scope naming
 * the conversation (placement.ts). A conversation that holds no app tabs (a space's channel, whose
 * apps are the space's tabs) gets none. Inside an environment already provided for the workspace
 * root (a host that serves its own apps data), that one is used.
 */
import { useContext, type ReactNode } from 'react';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { AppZonePage } from '@/components/office/app-zone/AppZonePage';
import { pageZoneRuntime } from '@/components/office/app-zone/lazy-runtime';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';

export function ConversationApps({ place, children }: { place: ConversationPlace | null; children: ReactNode }): JSX.Element {
  const outer: AppZoneEnvironment | null = useContext(AppZoneContext);
  if (place === null || outer?.nodeId === WORKSPACE_ROOT_ID) return <>{children}</>;
  return <AppZonePage nodeId={WORKSPACE_ROOT_ID} runtime={pageZoneRuntime}>{children}</AppZonePage>;
}
