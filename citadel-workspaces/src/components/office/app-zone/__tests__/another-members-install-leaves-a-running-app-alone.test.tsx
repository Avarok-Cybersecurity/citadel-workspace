/**
 * Every apps notice that changes installs makes the page read its data again, and each read hands
 * back every install, and the app's listing, as new objects. A running app is mounted from those
 * objects (use-placed-app.ts `useRuntimeMount`), so another member installing an unrelated app
 * closed and restarted it, and a restart leaves and rejoins its topics (zone-answers.test.tsx).
 * A re-read keeps the objects that did not change; one whose install did change still restarts.
 *
 * The kernel is the contract fake; its answers are cloned on the way out, as the wire hands back
 * new objects each read. The runtime records mounts and closes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppZone } from '../AppZone';
import { NO_GLUE, NO_PAGES, NO_TABS } from './doubles/no-tabs';
import { AppZoneContext, zoneClaims, type AppZoneEnvironment, type AppZoneHandle, type AppZoneMount, type AppZoneRuntime, type ZoneHost } from '../app-zone-environment';
import { useZoneData, type ZoneData } from '../use-zone-data';
import { eventEmitter } from '@/lib/event-emitter';
import { adoptPeerForMe } from '@/lib/citadel-apps/peer-for-me';
import type { CloseReason } from '@/lib/citadel-apps/sdk/generated/CloseReason';
import type { AppsTransport } from '@/lib/workspace-service/apps-operations';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { installOf, listingOf } from '@/test/app-manifests';

const NOTES_ID: string = 'com.acme.notes';
const NOTES: AppInstall = installOf(NOTES_ID, 'Workspace', { id: 'notes', granted: ['canvas'] });
const TIMER: AppInstall = installOf('com.acme.timer', 'Workspace', { id: 'timer', granted: ['canvas'] });

interface Recorder extends AppZoneRuntime { readonly mounts: AppInstall[]; readonly closes: CloseReason[] }

function recorder(): Recorder {
  const mounts: AppInstall[] = [];
  const closes: CloseReason[] = [];
  return {
    mounts, closes, mountPane: NO_TABS, mountPage: NO_PAGES, bindGlue: NO_GLUE,
    mount: (_host: ZoneHost, zone: AppZoneMount): AppZoneHandle => {
      mounts.push(zone.install);
      return { close: async (reason: CloseReason): Promise<void> => { closes.push(reason); } };
    },
  };
}

const CLAIMS: ReturnType<typeof zoneClaims> = zoneClaims();
function Page({ transport, runtime }: { transport: AppsTransport; runtime: AppZoneRuntime }): JSX.Element {
  const { data, reload }: ZoneData = useZoneData(transport);
  const env: AppZoneEnvironment = {
    nodeId: 'n-2', me: 'alice', ancestors: ['workspace-root'], mayInstall: 'yes', managesApps: 'no', runtime, data, reload,
    openLink: (): void => undefined, linkUrl: (): string => '', copyText: async (): Promise<void> => undefined, ...CLAIMS,
  };
  return <AppZoneContext.Provider value={env}><AppZone app={NOTES_ID} zone="notes" height={300} /></AppZoneContext.Provider>;
}

async function running(): Promise<{ kernel: FakeAppsKernel; runtime: Recorder }> {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'alice', visible: [listingOf({ id: NOTES_ID, name: 'Notes', version: '1.4.0' })], hidden: [], installs: [NOTES], permissions: new Set(), disabled: new Set() });
  const transport: AppsTransport = { request: async (r, isOurs) => structuredClone(await kernel.request(r, isOurs)) };
  const runtime: Recorder = recorder();
  render(<Page transport={transport} runtime={runtime} />);
  await waitFor(() => expect(runtime.mounts).toHaveLength(1));
  return { kernel, runtime };
}

/** The server's notice to every member that an install changed somewhere. */
async function installsChanged(): Promise<void> {
  act(() => { eventEmitter.emit('workspace:apps', { answer: 'InstallsChanged' }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe('a running app while another member changes installs', () => {
  beforeEach((): void => { adoptPeerForMe([]); });
  afterEach((): void => { adoptPeerForMe([]); });

  it('keeps running when an unrelated app is installed', async () => {
    const { kernel, runtime } = await running();
    kernel.world.installs = [NOTES, TIMER];
    await installsChanged();
    expect([runtime.mounts.length, runtime.closes], 'an unrelated install restarted the running app').toEqual([1, []]);
  });

  it('restarts when its own install changed (control: a change is not held back)', async () => {
    const { kernel, runtime } = await running();
    kernel.world.installs = [{ ...NOTES, granted: [] }];
    await installsChanged();
    await waitFor(() => expect(runtime.mounts).toHaveLength(2));
  });
});
