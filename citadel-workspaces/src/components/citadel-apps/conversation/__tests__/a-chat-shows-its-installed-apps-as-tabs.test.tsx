/**
 * A conversation's app tabs: one per app installed into that chat (or, in the Scratchpad, just for
 * this member), named by its listing, and none for a conversation that holds no apps. Real: the
 * hook, the zone data over the contract fake of the kernel, and the tab bar.
 */
import { describe, expect, it } from 'vitest';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppZoneContext, type AppZoneEnvironment } from '@/components/office/app-zone/app-zone-environment';
import { ChatTabBar, MESSAGES_TAB, type ChatTab } from '@/components/p2p/ChatTabBar';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { rootZoneEnv } from '@/test/root-zone-env';
import { installOf, listingOf } from '@/test/app-manifests';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { useConversationAppTabs } from '../use-conversation-app-tabs';

const INSTALLS: AppInstall[] = [
  installOf('dev.poll', { PeerChat: { members: ['alice', 'bob'] } }, { id: 'p', installed_at_ms: 2n }),
  installOf('dev.lanes', { SelfOnly: 'alice' }, { id: 'l', installed_at_ms: 3n }),
  installOf('dev.notes', 'Workspace', { id: 'n', installed_at_ms: 1n }),
];
const kernel = (): FakeAppsKernel => new FakeAppsKernel({
  me: 'alice', visible: [listingOf({ id: 'dev.poll', name: 'Quick Poll' }, 'workspace'), listingOf({ id: 'dev.lanes', name: 'Lanes' }, 'workspace')],
  hidden: [], installs: INSTALLS, permissions: new Set(), disabled: new Set(),
});
const WITH_BOB: ConversationPlace = { kind: 'chat', chat: { kind: 'peer_chat', peer: 'bob' } };

function tabsIn(place: ConversationPlace | null, k: FakeAppsKernel = kernel()): () => readonly ChatTab[] {
  const env: AppZoneEnvironment = rootZoneEnv(k, 'alice');
  const wrapper = ({ children }: { children: ReactNode }): JSX.Element => <AppZoneContext.Provider value={env}>{children}</AppZoneContext.Provider>;
  const { result } = renderHook(() => useConversationAppTabs(place), { wrapper });
  return () => result.current;
}

describe('a conversation’s app tabs', () => {
  it('are the apps installed into this chat, named by their listing', async () => {
    const tabs: () => readonly ChatTab[] = tabsIn(WITH_BOB);
    await waitFor(() => expect(tabs().map((t: ChatTab) => [t.id, t.type, t.title])).toEqual([['app:dev.poll', 'app', 'Quick Poll']]));
  });

  it('in the Scratchpad, are the apps installed just for me', async () => {
    const tabs: () => readonly ChatTab[] = tabsIn({ kind: 'me' });
    await waitFor(() => expect(tabs().map((t: ChatTab) => t.title)).toEqual(['Lanes']));
  });

  it('are none for another chat, and none where the conversation holds no apps', async () => {
    const other: () => readonly ChatTab[] = tabsIn({ kind: 'chat', chat: { kind: 'peer_chat', peer: 'carol' } });
    const none: () => readonly ChatTab[] = tabsIn(null);
    await new Promise((r) => setTimeout(r, 20));
    expect([other(), none()]).toEqual([[], []]);
  });

  it('is none for an app whose installer turned its tab off', async () => {
    const k: FakeAppsKernel = kernel();
    k.surfaces.set('p', ['side_panel']);
    const off: () => readonly ChatTab[] = tabsIn(WITH_BOB, k);
    const control: () => readonly ChatTab[] = tabsIn(WITH_BOB);
    await waitFor(() => expect(control().map((t: ChatTab) => t.title)).toEqual(['Quick Poll']));
    expect(off()).toEqual([]);
  });

  it('draws an app tab beside Messages, with no close control (it goes by uninstalling)', () => {
    const tabs: ChatTab[] = [MESSAGES_TAB, { id: 'app:dev.poll', type: 'app', title: 'Quick Poll' }];
    render(<ChatTabBar tabs={tabs} activeTabId="messages" onTabSelect={() => {}} onTabClose={() => {}} onTabMove={() => {}} onTabRename={async () => {}} renamable={() => false} trailing={null} inTitleBar={false} />);
    expect(screen.getByTestId('chat-tab-app:dev.poll').textContent).toBe('Quick Poll');
    expect(screen.queryByRole('button', { name: 'Close Quick Poll' })).toBeNull();
  });
});
