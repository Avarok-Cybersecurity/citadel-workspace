/** The organisation's ties to a workspace page: the people, the actions, which app runs where, and the version. */
import { useMemo } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { ancestorIdsOf } from '@/components/layout/sidebar/tree-node-utils';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { APP_VERSION } from '@/lib/about/app-version';
import { covers } from '@/lib/citadel-apps/install-covers';
import type { InstallsHere } from '@/lib/node-tabs/installed-tabs';
import type { WindowApp } from '@/lib/desktop/window-types';
import { OrgAbout } from './OrgAbout';
import type { CardAsk, OrgPorts } from './org-ports';

export function useOrgPorts(here: InstallsHere, openAbout: () => void): OrgPorts {
  const { nodes } = useWorkspace().state;
  return useMemo((): OrgPorts => ({
    About: (ask: CardAsk): JSX.Element => <OrgAbout key={ask.nodeId} {...ask} />,
    mayRun: (app: WindowApp, nodeId: string): boolean | null => (app.kind !== 'app' ? true : here.kind === 'unknown' ? null
      : here.installs.some((i: AppInstall): boolean => i.app_id === app.appId && covers(i.scope, here.me, nodeId, ancestorIdsOf(nodes, nodeId)))),
    version: `Version ${APP_VERSION}`,
    openAbout,
  }), [nodes, here, openAbout]);
}
