/**
 * An app tab hands a ready install to the page runtime's `mountPane` (never `mount`, which is a
 * zone's), refuses an app whose manifest cannot be a tab, and closes the app with `unmount` when
 * the reader switches to another tab (the panel unmounts).
 *
 * Real: NodeTabs, useNodeTabs, AppTabPane and its hooks, the zone state. Doubles: the runtime (the
 * seam, recording what it is asked), the zone's data port, the chat and call components (they need
 * a live session and are not under test) and the permission hook (its answer is the input here).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Installs not known: every stored tab shows (installed-tabs.ts); these are about the stored list.
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { listedApps, type ListedApp } from '@/lib/citadel-apps/listing-model';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import { forgetAllTabs } from '@/lib/node-tabs/tab-memory';
import { installOf, listingOf } from '@/test/app-manifests';
import { AppZoneContext, zoneClaims, type AppTabMount, type AppZoneEnvironment, type AppZoneHandle, type AppZoneRuntime } from '../../app-zone/app-zone-environment';
import { NO_GLUE, NO_PAGES, ANSWER_TAKEN, NO_INSTALL } from '../../app-zone/__tests__/doubles/no-tabs';
import { pageScreen } from '@/lib/fullscreen/page-screen';

vi.mock('../../NodeChat', () => ({ NodeChat: (): JSX.Element => <div data-testid="chat-view" /> }));
vi.mock('@/components/call/GroupCallControls', () => ({ GroupCallControls: (): JSX.Element => <div /> }));
vi.mock('@/components/call/GroupCallDock', () => ({ GroupCallDock: (): JSX.Element => <div /> }));
vi.mock('@/hooks/use-domain-call-members', () => ({ useDomainCallMembers: (): unknown => ({ callable: [], notConnected: [] }) }));
vi.mock('@/hooks/use-permission', () => ({ usePermission: (): unknown => ({ allowed: false, loading: false, unanswered: false, answered: true }) }));

const { NodeTabs } = await import('../NodeTabs');
const { useNodeTabs } = await import('../use-node-tabs');
const { AppTabPane } = await import('../../app-zone/AppTabPane');

const APP: string = 'com.acme.kanban';
const AS_TAB: ListedApp = listedApps([listingOf({ id: APP, name: 'Kanban', version: '1.4.0', surfaces: ['node_tab'] })])[0];
const ZONE_ONLY: ListedApp = listedApps([listingOf({ id: APP, name: 'Kanban', version: '1.4.0', surfaces: ['md_zone'] })])[0];
const INSTALL: AppInstall = installOf(APP, 'Workspace', { id: 'i1' });

interface Recording { panes: AppTabMount[]; zones: number; closes: CloseReason[] }

function recordingRuntime(rec: Recording): AppZoneRuntime {
  const handle = (): AppZoneHandle => ({ close: async (reason: CloseReason): Promise<void> => { rec.closes.push(reason); } });
  return {
    mount: (): AppZoneHandle => { rec.zones++; return handle(); },
    mountPane: (_host, tab: AppTabMount): AppZoneHandle => { rec.panes.push(tab); return handle(); },
    mountPage: NO_PAGES,
    bindGlue: NO_GLUE,
  };
}

function env(listing: ListedApp, runtime: AppZoneRuntime): AppZoneEnvironment {
  return {
    nodeId: 'n1', me: 'alice', ancestors: [], mayInstall: 'yes', managesApps: 'no', runtime,
    data: { listing: async () => ({ ok: true, value: listing }), installs: async () => ({ ok: true, value: [INSTALL] }), setDisabledForMe: async (_i: string, d: boolean) => ({ ok: true, value: d }), surfaceChoices: async () => ({ ok: true, value: new Map() }), setPeerConsentForMe: ANSWER_TAKEN, install: NO_INSTALL, uninstall: async () => ({ ok: false, refusal: 'Unavailable' }) },
    // Nothing here presses "Try again": the data never fails to load.
    reload: (): void => undefined,
    openLink: () => undefined, linkUrl: () => '', copyText: async () => undefined, ...zoneClaims(),
  };
}

const REFUSING: import('../use-node-tabs').NodeTabsWriter = {
  writeNodeTabs: (): Promise<void> => Promise.reject(new Error('this test writes no tabs')),
  setDefaultAppTabs: (): Promise<void> => Promise.reject(new Error('this test writes no tabs')),
};

function Pane({ zoneEnv }: { zoneEnv: AppZoneEnvironment }): JSX.Element {
  const model: import('../use-node-tabs').NodeTabsModel = useNodeTabs({ nodeId: 'n1', chatEnabled: false, nodeMetadata: { app_tabs: [APP] }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN, writer: REFUSING, memory: null });
  return (
    <AppZoneContext.Provider value={zoneEnv}>
      <NodeTabs screen={pageScreen}
        model={model} contentView={<div data-testid="the-page" />} chatChannelId={null} nodeId="n1" roomName="Platform"
        currentUserId="1" currentUserName="alice" currentUserCid={1n} rules={null} desktopPanel={null}
        appPanel={(appId: string): JSX.Element => <AppTabPane appId={appId} tabId={appId} placed="tab" file={null} card={false} />}
      />
    </AppZoneContext.Provider>
  );
}

describe('an app tab', () => {
  beforeEach((): void => { cleanup(); forgetAllTabs(); });

  it('mounts its app as a tab, and switching away closes it with unmount', async () => {
    const rec: Recording = { panes: [], zones: 0, closes: [] };
    render(<Pane zoneEnv={env(AS_TAB, recordingRuntime(rec))} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Kanban' }));
    await waitFor(() => expect(rec.panes).toHaveLength(1));
    expect(rec.panes[0]).toMatchObject({ tabId: APP, nodeId: 'n1', me: 'alice', install: { id: 'i1' } });
    expect(rec.zones).toBe(0);
    expect(screen.getByTestId('app-tab-host')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Page' }));
    await waitFor(() => expect(rec.closes).toEqual(['unmount']));
  });

  it('an app that cannot be a tab is refused before anything mounts (control: one that can is mounted)', async () => {
    const rec: Recording = { panes: [], zones: 0, closes: [] };
    render(<Pane zoneEnv={env(ZONE_ONLY, recordingRuntime(rec))} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Kanban' }));
    await waitFor(() => expect(screen.getByTestId('app-zone-required').dataset.zoneState).toBe('wrong-surface'));
    expect(screen.getByTestId('app-zone-required').textContent).toContain('Kanban cannot be shown in a tab.');
    expect([rec.panes.length, rec.zones]).toEqual([0, 0]);
  });
});
