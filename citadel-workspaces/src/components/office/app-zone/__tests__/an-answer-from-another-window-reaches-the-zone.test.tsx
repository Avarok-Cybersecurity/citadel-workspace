/**
 * A member who answers an app's direct-connection questions in another window: the kernel's
 * `PeerAnswersChanged` reaches this window too (apps-other-window.ts), and the zone here must act
 * on it. It did not: the page read its data again only on notices that change installs, so a zone
 * waiting on the answers kept asking until a reload (Compute Pool step 7, UI run 49035675806).
 * A running app must not be restarted by it either: a restart leaves and rejoins its topics
 * (zone-answers.test.tsx says why), so the notice reads the answers again and keeps the page's data.
 *
 * The kernel is the contract fake; its answers are cloned on the way out, as the wire hands back a
 * new object each read. The runtime records mounts and closes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import type { AppInstall, PeerForMe } from 'citadel-workspace-client-ts';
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

const POOL_ID: string = 'com.acme.pool';
const INSTALL: AppInstall = installOf(POOL_ID, 'Workspace', { id: 'pool', granted: ['canvas', 'ihttp.p2p.serve', 'ihttp.p2p.call'] });
const ANSWERED: PeerForMe = { install_id: INSTALL.id, consent: { serve: true, call: true, topics: false, at_ms: 5n }, blocked: [] };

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

function Page({ transport, runtime }: { transport: AppsTransport; runtime: AppZoneRuntime }): JSX.Element {
  const { data, reload }: ZoneData = useZoneData(transport);
  const env: AppZoneEnvironment = {
    nodeId: 'n-2', me: 'alice', ancestors: ['workspace-root'], mayInstall: 'yes', managesApps: 'no', runtime, data, reload,
    openLink: (): void => undefined, linkUrl: (): string => '', copyText: async (): Promise<void> => undefined, ...CLAIMS,
  };
  return <AppZoneContext.Provider value={env}><AppZone app={POOL_ID} zone="pool" height={300} /></AppZoneContext.Provider>;
}
const CLAIMS: ReturnType<typeof zoneClaims> = zoneClaims();

function world(): { kernel: FakeAppsKernel; transport: AppsTransport } {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'alice', visible: [listingOf({ id: POOL_ID, name: 'Pool', version: '1.4.0' })], hidden: [], installs: [INSTALL], permissions: new Set(), disabled: new Set() });
  return { kernel, transport: { request: async (r, isOurs) => structuredClone(await kernel.request(r, isOurs)) } };
}

/** Another window of alice's answered: the kernel holds the answer, and tells alice's session. */
function answeredElsewhere(kernel: FakeAppsKernel, answer: PeerForMe): void {
  kernel.peer.set(answer.install_id, answer);
  act(() => { eventEmitter.emit('workspace:apps', { answer: 'PeerAnswersChanged' }); });
}

describe('an answer given in another window of the same member', () => {
  beforeEach((): void => { adoptPeerForMe([]); });
  afterEach((): void => { adoptPeerForMe([]); });

  it('starts the zone that was waiting on it', async () => {
    const { kernel, transport } = world();
    const runtime: Recorder = recorder();
    render(<Page transport={transport} runtime={runtime} />);
    await waitFor(() => expect(document.querySelector('[data-testid="app-zone-host"]')).toBeNull());
    await act(async () => { await Promise.resolve(); });
    expect(runtime.mounts, 'the zone started before anyone answered').toHaveLength(0);
    answeredElsewhere(kernel, ANSWERED);
    await waitFor(() => expect(runtime.mounts, 'the zone kept asking after the answer came from another window').toHaveLength(1));
  });

  it('does not restart an app already running', async () => {
    const { kernel, transport } = world();
    kernel.peer.set(INSTALL.id, ANSWERED);
    const runtime: Recorder = recorder();
    render(<Page transport={transport} runtime={runtime} />);
    await waitFor(() => expect(runtime.mounts).toHaveLength(1));
    answeredElsewhere(kernel, { ...ANSWERED, consent: { ...ANSWERED.consent, serve: false, at_ms: 6n } });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect([runtime.mounts.length, runtime.closes], 'the running app was restarted').toEqual([1, []]);
  });
});
