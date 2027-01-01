/** The runtime is handed the list of the window an app is in, the frame's own; and in a tab, none. The runtime is a recording double: nothing here runs an app. */
import { render, waitFor } from '@testing-library/react';
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { WindowPeopleProvider } from '@/components/desktop/people/window-people-context';
import type { PeopleStore, WindowPerson } from '@/lib/desktop/people/window-people';
import { createValueStore } from '@/lib/value-store';
import { installOf } from '@/test/app-install-fixture';
import { listedApps } from '@/lib/citadel-apps/listing-model';
import { listingOf } from '@/test/app-manifests';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { RuntimeTab } from '../app-tab-hosts';
import type { AppZoneEnvironment, AppZoneHandle, AppZoneRuntime, PaneMount, ZoneHost } from '../app-zone-environment';

const APP: string = 'com.acme.kanban';
const MANIFEST: AppManifest = listedApps([listingOf({ id: APP, name: 'Kanban', surfaces: ['desktop_window'] })])[0].manifest;
const STATE: WorkspaceState = { nodes: {}, members: {} } as unknown as WorkspaceState;

async function handed(around: (child: ReactNode) => ReactNode): Promise<PeopleStore | null> {
  const mounts: PaneMount[] = [];
  const unused = (): never => { throw new Error('only a pane is mounted here'); };
  const runtime: AppZoneRuntime = { mount: unused, mountPage: unused, bindGlue: unused, mountPane: (_: ZoneHost, tab: PaneMount): AppZoneHandle => { mounts.push(tab); return { close: async (): Promise<void> => undefined }; } };
  const env: AppZoneEnvironment = { runtime } as unknown as AppZoneEnvironment;
  render(<WorkspaceProvider state={STATE}>{around(<RuntimeTab env={env} runtime={runtime} install={installOf(APP, 'Workspace')} manifest={MANIFEST} reasonFor={() => 'unmount'} tabId="t" placed="window" nodeId="n" me="amy" file={null} card={false} />)}</WorkspaceProvider>);
  await waitFor((): void => expect(mounts).toHaveLength(1));
  return mounts[0].people;
}

it('hands on the window’s own list, and none where there is no window', async () => {
  const store: PeopleStore = createValueStore<readonly WindowPerson[]>('people', []);
  expect(await handed((child) => <WindowPeopleProvider value={store}>{child}</WindowPeopleProvider>)).toBe(store);
  expect(await handed((child) => child)).toBeNull();
});
