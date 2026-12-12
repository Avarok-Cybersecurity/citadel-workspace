/**
 * The App Store page over the contract fake of the kernel (src/test/apps-kernel-fake.ts): a Citadel
 * app to feature (the shipped Calendar's manifest, signed with the first-party key) and two other
 * listings built from the manifest the Rust tests hold valid, all published to this workspace so the fake installs them. The viewer
 * holds what installing for themselves takes. What the fake installed is left on
 * `window.__installs` for the checks; it is the harness's, never the app's.
 */
import { AppStore } from '@/components/citadel-apps/store/AppStore';
import { FIRST_PARTY_PUBLISHER_KEYS } from '@/lib/citadel-apps/first-party/publisher-keys';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { browserClock } from '@/lib/browser-clock';
import { installOf } from '@/test/app-install-fixture';
import manifestText from '../../../../apps/first-party/calendar/manifest.json?raw';
import casesText from '../../../../apps/catalogue/fixtures/manifest-cases.json?raw';

const ROOT = 'workspace-root';
const HELD = new Set(['AppInstall', 'AppInstallAllowStorage']);
const BASE = JSON.parse(manifestText);

/** A third-party app: the manifest the kernel's tests hold valid, under another name. */
const THIRD_PARTY = JSON.parse(casesText).base;

function listing(base, changes) {
  const manifest = JSON.parse(JSON.stringify({ ...base, ...changes }));
  return { source: { WorkspaceRegistry: { entry_id: `entry-${manifest.id}` } }, manifest_bytes: new TextEncoder().encode(JSON.stringify(manifest)), signature: '0'.repeat(6618) };
}

const STORAGE = { cap: 'storage.user', why: 'Remembers what you chose', optional: false };
/** A third-party app a chat can hold: the store lists it, and a chat scenario has it installed. */
export const POLL_LISTING = listing(THIRD_PARTY, { id: 'dev.example.poll', name: 'Quick Poll', summary: 'Ask the chat a question and see the answers come in.', categories: ['communication'], icon: BASE.icon, capabilities: [STORAGE] });
/** A third-party app for the side panel: a chat or the Scratchpad keeps it beside the messages. */
export const NOTES_LISTING = listing(THIRD_PARTY, { id: 'dev.example.notes', name: 'Sticky Notes', summary: 'Notes beside the conversation.', categories: ['productivity'], icon: BASE.icon, capabilities: [STORAGE], surfaces: ['side_panel', 'node_tab'] });
/** A third-party app with a button in a space's top bar. */
export const TIMER_LISTING = listing(THIRD_PARTY, { id: 'dev.example.timer', name: 'Timer', summary: 'A shared countdown.', categories: ['productivity'], icon: BASE.icon, capabilities: [STORAGE], surfaces: ['top_bar', 'node_tab'] });
const LISTINGS = [
  listing(BASE, { publisher: { ...BASE.publisher, mldsa65_public_key: FIRST_PARTY_PUBLISHER_KEYS[0] } }),
  POLL_LISTING,
  listing(THIRD_PARTY, { id: 'dev.example.lanes', name: 'Lanes', summary: 'Cards in lanes for the work a space is doing.', categories: ['planning'], icon: BASE.icon, capabilities: [STORAGE] }),
];

const VIEWER = {
  me: 'alice', rootId: ROOT, nodeId: 'n-1', chat: null, nodeName: (id) => (id === 'n-1' ? 'Engineering' : null),
  ancestors: (id) => (id === 'n-1' ? [ROOT] : []), authority: { holds: (p) => (HELD.has(p) ? 'yes' : 'no') },
  reach: () => ({ people: 3, pagesBelow: 0 }), members: ['alice', 'bob', 'carol'], serverAddress: null, origin: window.location.origin,
};
const depsOf = (kernel) => ({ transport: kernel, fetchText: async () => JSON.stringify({ format: 1, catalogue_version: 1, entries: [] }), clock: browserClock });

function Store() {
  const kernel = new FakeAppsKernel({ me: 'alice', visible: LISTINGS, hidden: [], installs: [], permissions: HELD, disabled: new Set() });
  window.__installs = () => kernel.world.installs.map((i) => [i.app_id, i.scope]);
  return <main className="w-full min-w-0"><AppStore request={{ kind: 'browse' }} deps={depsOf(kernel)} viewer={VIEWER} onLeave={() => {}} /></main>;
}

/** Quick Poll installed for alice, with two reviews: bob's one long unbroken word, carol's short. */
function Reviews() {
  const kernel = new FakeAppsKernel({ me: 'alice', visible: LISTINGS, hidden: [], installs: [installOf('dev.example.poll', { SelfOnly: 'alice' })], permissions: HELD, disabled: new Set() });
  kernel.reviews.byApp.set('dev.example.poll', [
    { app_id: 'dev.example.poll', author: 'bob', stars: 2, text: `Slow${'o'.repeat(160)} on Mondays`, at_ms: 1n },
    { app_id: 'dev.example.poll', author: 'carol', stars: 5, text: 'We stopped arguing about release nights.', at_ms: 2n },
  ]);
  return <main className="w-full min-w-0"><AppStore request={{ kind: 'browse' }} deps={depsOf(kernel)} viewer={VIEWER} onLeave={() => {}} /></main>;
}

/** Carol, who could install Quick Poll, with alice's request for it waiting. */
function Requests() {
  const kernel = new FakeAppsKernel({ me: 'carol', visible: LISTINGS, hidden: [], installs: [], permissions: new Set([...HELD, 'AppInstallScoped']), disabled: new Set() });
  kernel.asks.approvers.add('carol');
  kernel.asks.asks.push({
    id: 'ask-1', app_id: 'dev.example.poll', app_name: 'Quick Poll', version: '1.0.0', scope: 'Workspace', capabilities: ['storage.user'],
    note: `Could we have this for the retro${'o'.repeat(120)}?`, asked_by: 'alice', asked_at_ms: 1n, state: 'Open',
  });
  return <main className="w-full min-w-0"><AppStore request={{ kind: 'requests' }} deps={depsOf(kernel)} viewer={{ ...VIEWER, me: 'carol' }} onLeave={() => {}} /></main>;
}

export const APP_STORE_SCENARIOS = { 'app-store-page': Store, 'app-store-reviews': Reviews, 'app-store-requests': Requests };
