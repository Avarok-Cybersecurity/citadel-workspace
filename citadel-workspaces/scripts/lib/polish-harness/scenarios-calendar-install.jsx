/**
 * The App Store adding the shipped Calendar (its real manifest) over the contract fake of the
 * kernel (src/test/apps-kernel-fake.ts), opened three ways: on the page Engineering, from a group
 * chat with bob and carol, and from a chat with bob. The viewer holds every permission an install
 * at any place needs, so each place can be chosen. What the fake kernel installed is left on
 * `window.__installs` for the checks; it is the harness's, never the app's.
 */
import { AppStore } from '@/components/citadel-apps/store/AppStore';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { browserClock } from '@/lib/browser-clock';
import manifestText from '../../../../apps/first-party/calendar/manifest.json?raw';

const ROOT = 'workspace-root';
const HELD = new Set([
  'AppInstall', 'AppInstallScoped', 'UpdateNodeSettings', 'AppInstallAllowNodeRead', 'AppInstallAllowStorage', 'AppInstallAllowInternalServe',
  'AppInstallAllowInternalCall', 'AppInstallAllowGroupTopics', 'AppInstallAllowMembers', 'AppInstallAllowNotifications',
]);
const CALENDAR = { source: { WorkspaceRegistry: { entry_id: 'entry-calendar' } }, manifest_bytes: new TextEncoder().encode(manifestText), signature: '0'.repeat(6618) };

function Install({ chat }) {
  const kernel = new FakeAppsKernel({ me: 'alice', visible: [CALENDAR], hidden: [], installs: [], permissions: HELD, disabled: new Set() });
  window.__installs = () => kernel.world.installs.map((i) => i.scope);
  const viewer = {
    me: 'alice', rootId: ROOT, nodeId: 'n-1', chat, nodeName: (id) => (id === 'n-1' ? 'Engineering' : null),
    ancestors: (id) => (id === 'n-1' ? [ROOT] : []), authority: { holds: (p) => (HELD.has(p) ? 'yes' : 'no') },
    reach: () => ({ people: 3, pagesBelow: 0 }), members: ['alice', 'bob', 'carol'], serverAddress: null, origin: window.location.origin,
  };
  const deps = { transport: kernel, fetchText: async () => JSON.stringify({ format: 1, catalogue_version: 1, entries: [] }), clock: browserClock };
  return <AppStore request={chat === null ? { kind: 'browse' } : { kind: 'chat', chat }} deps={deps} viewer={viewer} onLeave={() => {}} />;
}

export const CALENDAR_INSTALL_SCENARIOS = {
  'calendar-install-page': () => <Install chat={null} />,
  'calendar-install-group': () => <Install chat={{ kind: 'group_chat', groupId: 'g-design', members: ['alice', 'bob', 'carol'] }} />,
  'calendar-install-peer': () => <Install chat={{ kind: 'peer_chat', peer: 'bob' }} />,
};
