/**
 * The side panel and top-bar hosts over the kernel fake: an app is in the panel or the bar only
 * while its installer kept that surface on; the panel collapses (the app kept running) and
 * closes; a top-bar button opens its app in the panel; on a phone the bar's buttons are "More
 * actions" rows instead. With nothing to hold, the place is drawn as it was.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import type { AppInstall, AppListing, AppSurface } from 'citadel-workspace-client-ts';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';
import { cap, listingOf } from '@/test/app-manifests';
import { installOf } from '@/test/app-install-fixture';
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import { OfficeBarContext, type OfficeBar } from '@/components/office/office-header-slot';
import type { MoreAction } from '@/components/office/OfficeMoreMenu';
import type { SurfaceChoices } from '@/lib/workspace-service/apps-surface-operations';
import type { PlacedApp } from '@/lib/citadel-apps/place-surfaces';
import { usePlaceSurfaces, type PlaceSurfaces } from '../use-place-surfaces';
import { PlaceWithPanel } from '../PlaceWithPanel';
import { TopBarApps } from '../TopBarApps';

const NOTES: AppListing = listingOf({ id: 'com.acme.notes', name: 'Notes', capabilities: [cap('canvas')], scopes: ['workspace'], surfaces: ['side_panel', 'top_bar'] }, 'workspace');
const TIMER: AppListing = listingOf({ id: 'com.acme.timer', name: 'Timer', capabilities: [cap('canvas')], scopes: ['workspace'], surfaces: ['top_bar', 'node_tab'] }, 'workspace');
const INSTALLS: AppInstall[] = [installOf('com.acme.notes', 'Workspace'), installOf('com.acme.timer', 'Workspace')];

function Place({ chosen, rows }: { chosen: SurfaceChoices; rows: (actions: readonly MoreAction[]) => void }): JSX.Element {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const surfaces: PlaceSurfaces = usePlaceSurfaces(INSTALLS, chosen);
  const bar: OfficeBar = { calls: null, setTabActions: () => undefined, apps: slot, setAppActions: rows, edit: { start: () => undefined, blocked: null, editing: false } };
  return (
    <OfficeBarContext.Provider value={bar}>
      <div ref={setSlot} data-testid="bar" />
      <TopBarApps surfaces={surfaces} />
      <PlaceWithPanel surfaces={surfaces} renderApp={(app: PlacedApp): ReactNode => <p data-testid="running">{app.manifest.name}</p>}>
        <p data-testid="messages">messages</p>
      </PlaceWithPanel>
    </OfficeBarContext.Provider>
  );
}

function renderPlace(chosen: SurfaceChoices = new Map(), rows: (actions: readonly MoreAction[]) => void = vi.fn()): void {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'alice', visible: [NOTES, TIMER], hidden: [], installs: INSTALLS, permissions: new Set(), disabled: new Set() });
  render(<AppZoneContext.Provider value={rootZoneEnv(kernel, 'alice')}><Place chosen={chosen} rows={rows} /></AppZoneContext.Provider>);
}

const buttons = (): string[] => screen.queryAllByTestId('app-top-bar-button').map((b) => b.getAttribute('data-app-id') ?? '');

describe('apps beside a place', () => {
  it('holds the side-panel app and puts each top-bar app in the bar', async () => {
    renderPlace();
    expect((await screen.findByTestId('app-side-panel')).getAttribute('data-app-id')).toBe('com.acme.notes');
    expect(screen.getByTestId('running').textContent).toBe('Notes');
    expect(buttons()).toEqual(['com.acme.notes', 'com.acme.timer']);
  });

  it('leaves out a surface its installer turned off, and draws the place as it was', async () => {
    renderPlace(new Map<string, AppSurface[]>([['install-com.acme.notes', ['top_bar']], ['install-com.acme.timer', ['node_tab']]]));
    await waitFor(() => expect(buttons()).toEqual(['com.acme.notes']));
    expect(screen.queryByTestId('place-with-panel')).toBeNull();
    expect(screen.getByTestId('messages')).toBeTruthy();
  });

  it('collapses with the app still running, and closes; a top-bar button opens it again', async () => {
    renderPlace();
    fireEvent.click(await screen.findByTestId('app-side-panel-collapse'));
    expect(screen.getByTestId('app-side-panel').getAttribute('data-collapsed')).toBe('true');
    expect(screen.getByTestId('running').textContent).toBe('Notes');
    fireEvent.click(screen.getByTestId('app-side-panel-expand'));
    fireEvent.click(screen.getByTestId('app-side-panel-close'));
    expect(screen.queryByTestId('app-side-panel')).toBeNull();
    fireEvent.click(screen.getAllByTestId('app-top-bar-button')[1]);
    expect(screen.getByTestId('app-side-panel').getAttribute('data-app-id')).toBe('com.acme.timer');
  });

  it('gives "More actions" a phone-only row for each top-bar app', async () => {
    const rows: Mock = vi.fn();
    renderPlace(new Map(), rows);
    await waitFor(() => expect(rows).toHaveBeenLastCalledWith([
      expect.objectContaining({ label: 'Open Notes', phoneOnly: true }), expect.objectContaining({ label: 'Open Timer', phoneOnly: true }),
    ]));
  });
});
