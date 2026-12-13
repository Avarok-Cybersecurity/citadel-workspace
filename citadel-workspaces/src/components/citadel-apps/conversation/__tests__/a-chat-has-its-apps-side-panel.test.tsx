/**
 * A conversation's side panel: an app installed just for this member keeps the Scratchpad's
 * panel while its installer kept `side_panel` on; one with the panel turned off, or installed
 * elsewhere, gives none, and the conversation is drawn as it was.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { AppInstall, AppListing, AppSurface } from 'citadel-workspace-client-ts';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';
import { cap, listingOf } from '@/test/app-manifests';
import { installOf } from '@/test/app-install-fixture';
import { AppZoneContext } from '@/components/office/app-zone/app-zone-environment';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { ConversationWithPanel } from '../ConversationWithPanel';

const NOTES: AppListing = listingOf({ id: 'com.acme.notes', name: 'Notes', capabilities: [cap('canvas')], scopes: ['self', 'peer_chat'], surfaces: ['side_panel', 'node_tab'] }, 'workspace');
const TAB_ONLY: AppListing = listingOf({ id: 'com.acme.tab', name: 'Tab', capabilities: [cap('canvas')], scopes: ['self'], surfaces: ['node_tab'] }, 'workspace');
const ME: ConversationPlace = { kind: 'me' };
const read = (kernel: FakeAppsKernel, appId: string): boolean => kernel.requests.some((r) => typeof r === 'object' && 'GetListing' in r && r.GetListing.app_id === appId);

function renderChat(installs: AppInstall[], off: boolean = false): FakeAppsKernel {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'alice', visible: [NOTES, TAB_ONLY], hidden: [], installs, permissions: new Set(), disabled: new Set() });
  if (off) kernel.surfaces.set(installs[0].id, ['node_tab'] as AppSurface[]);
  render(<AppZoneContext.Provider value={rootZoneEnv(kernel, 'alice')}><ConversationWithPanel place={ME}><p data-testid="messages">messages</p></ConversationWithPanel></AppZoneContext.Provider>);
  return kernel;
}

describe('a conversation’s side panel', () => {
  it('holds an app installed just for me that keeps the panel on', async () => {
    renderChat([installOf('com.acme.notes', { SelfOnly: 'alice' })]);
    expect((await screen.findByTestId('app-side-panel')).getAttribute('data-app-id')).toBe('com.acme.notes');
    expect(screen.getByTestId('messages')).toBeTruthy();
  });

  it('holds none for one whose installer turned the panel off', async () => {
    const kernel: FakeAppsKernel = renderChat([installOf('com.acme.notes', { SelfOnly: 'alice' })], true);
    await waitFor(() => expect(kernel.requests).toContain('ListSurfaceChoices'));
    await waitFor(() => expect(kernel.requests.some((r) => typeof r === 'object' && 'GetListing' in r)).toBe(true));
    expect(screen.queryByTestId('app-side-panel')).toBeNull();
  });

  it('holds none for one installed in another chat', async () => {
    // An app that is here, read beside it, shows the reading is done: the other was never asked for.
    const kernel: FakeAppsKernel = renderChat([installOf('com.acme.notes', { PeerChat: { members: ['alice', 'carol'] } }), installOf('com.acme.tab', { SelfOnly: 'alice' })]);
    await waitFor(() => expect(read(kernel, 'com.acme.tab')).toBe(true));
    expect(read(kernel, 'com.acme.notes')).toBe(false);
    expect(screen.queryByTestId('app-side-panel')).toBeNull();
  });
});
