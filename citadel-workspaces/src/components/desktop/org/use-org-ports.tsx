/** The organisation's ties to a workspace page: the people, the actions, which app runs where, and the version. */
import { useMemo } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { ancestorIdsOf } from '@/components/layout/sidebar/tree-node-utils';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { covers } from '@/lib/citadel-apps/install-covers';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { WindowApp } from '@/lib/desktop/window-types';
import { OrgAbout, useShippedVersion } from './OrgAbout';
import type { CardAsk, OrgPorts } from './org-ports';

export function useOrgPorts(here: InstallsHere): OrgPorts {
  const { nodes } = useWorkspace().state;
  const version: string | null = useShippedVersion();
  return useMemo((): OrgPorts => ({
    About: (ask: CardAsk): JSX.Element => <OrgAbout key={ask.nodeId} {...ask} />,
    mayRun: (app: WindowApp, nodeId: string): boolean | null => (app.kind !== 'app' ? true : here.kind === 'unknown' ? null
      : here.installs.some((i: AppInstall): boolean => i.app_id === app.appId && covers(i.scope, here.me, nodeId, ancestorIdsOf(nodes, nodeId)))),
    version: version === null ? null : `Version ${version}`,
    // The About page's own action goes here once it is on this branch.
    openAbout: null,
  }), [nodes, version, here]);
}
