/**
 * The Calendar opened in a chat, as the chat header opens it (ChatCalendarHere, over the shipped
 * engine, the real ports and gate, and the kernel's contract fake for the apps data). The chat is
 * the design group (alice, bob, carol). Each install's storage is its own in-memory store, as the
 * kernel keeps it per install: the design chat's holds carol's planning, and alice's chat with
 * carol (another install) holds their lunch. Binding an install is the page runtime's seam,
 * answered here with a glue instance over that install's store; how many are bound at once is
 * left on `window.__bindings`.
 *
 * `calendar-chat` opens with the Calendar added; the harness's own "Open as bob" button (not the
 * app's) reopens it as bob over the same stores, as bob's own browser would. `calendar-chat-absent`
 * opens a chat without one, and its "Add" installs it at the chat, through the zone's data port, to the fake kernel.
 * `calendar-chat-header` is a direct chat's real header with the way in beside its other actions.
 * The stores' keys and a decoder are on `window` for the checks; they are the harness's.
 */
import { useEffect, useState } from 'react';
import * as glue from '../../../vendor/calendar/calendar_glue.js';
import wasmUrl from '../../../public/calendar/calendar_glue_bg.wasm?url';
import { ChatCalendarHere } from '@/components/calendar/chat/ChatCalendar';
import { CalendarSideHere } from '@/components/calendar/side/CalendarSide';
import { SIDE_COLUMN_CLASS, SIDE_SHEET_CLASS } from '@/components/calendar/side/CalendarSideHost';
import { SIDE_COLUMN_MIN_PX } from '@/components/calendar/side/side-layout';
import { ChatCalendarButton } from '@/components/calendar/chat/ChatCalendarButton';
import { P2PChatHeader } from '@/components/p2p/P2PChatHeader';
import { AppsModal } from '@/components/citadel-apps/marketplace/AppsModal';
import { AppZoneContext, zoneClaims } from '@/components/office/app-zone/app-zone-environment';
import { zoneDataFrom } from '@/components/office/app-zone/zone-data';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { browserClock } from '@/lib/browser-clock';
import { closeAppsModal, useAppsModalRequest } from '@/lib/citadel-apps/apps-modal-store';
import { glueInstance } from '@/lib/citadel-apps/host/glue-instance';
import { STANDARD_HOST_POLICY } from '@/lib/citadel-apps/host/limits';
import { treeNodesPort } from '@/lib/citadel-apps/runtime/nodes-port';
import { oneWindow } from '@/lib/citadel-apps/runtime/__tests__/one-window';
import { CALENDAR_APP_ID } from '@/lib/calendar/app-id';
import { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { intlOffsetAt } from '@/lib/calendar/engine/intl-offsets';
import { event, utc } from '@/lib/calendar/__tests__/event-fixture';
import { MemoryStore } from '@/lib/calendar/__tests__/memory-store';
import { encodeSettings, SETTINGS_KEY } from '@/lib/calendar/zones';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { installOf } from '@/test/app-install-fixture';
import { pinnedClock } from './pinned-clock.js';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { workspaceState } from './workspace-state';
import manifestText from '../../../../apps/first-party/calendar/manifest.json?raw';
// The Calendar's stylesheet loads with it, as its entries (CalendarMount, the chat button) load it.
import '@/components/calendar/calendar.css';

const PAGE_CLOCK = pinnedClock();
const ZONE = 'America/New_York';
const PEOPLE = ['alice', 'bob', 'carol'];
/** @type {import('@/lib/citadel-apps/chat-scope').ChatPlace} */
const DESIGN = { kind: 'group_chat', groupId: 'g-design', members: ['bob', 'carol'] };
/**
 * The same chat as bob sees it: the others are alice and carol.
 * @type {import('@/lib/citadel-apps/chat-scope').ChatPlace}
 */
const AS_BOB = { kind: 'group_chat', groupId: 'g-design', members: ['alice', 'carol'] };
/** @type {import('citadel-workspace-client-ts').Capability[]} */
const GRANTED = ['canvas', 'storage.user', 'storage.scope', 'storage.node', 'storage.node.authored', 'nodes.read'];
const CALENDAR = { source: { WorkspaceRegistry: { entry_id: 'entry-calendar' } }, manifest_bytes: new TextEncoder().encode(manifestText), signature: '0'.repeat(6618) };
const HELD = new Set(['AppInstall', 'AppInstallScoped', 'UpdateNodeSettings', 'AppInstallAllowNodeRead', 'AppInstallAllowStorage', 'AppInstallAllowInternalServe',
  'AppInstallAllowInternalCall', 'AppInstallAllowGroupTopics', 'AppInstallAllowMembers', 'AppInstallAllowNotifications']);
const CHAT_INSTALLS = [
  installOf(CALENDAR_APP_ID, { GroupChat: { group_id: 'g-design', members: PEOPLE } }, { id: 'design', granted: GRANTED }),
  installOf(CALENDAR_APP_ID, { PeerChat: { members: ['alice', 'carol'] } }, { id: 'with-carol', granted: GRANTED }),
];
/** The workspace's Calendar, for the column: without topics it starts as is; with them it asks first. */
const workspaceInstall = (asks) => installOf(CALENDAR_APP_ID, 'Workspace', { id: 'ws', granted: asks ? [...GRANTED, 'group.topic.subscribe', 'group.topic.publish'] : GRANTED });
const member = (username) => ({ id: username, createdAt: 0, updatedAt: 0, username, displayName: username, isOnline: null, banned: false });
const once = (from, to) => ({ once: { start_ms: utc(from), end_ms: utc(to) } });

/** Every install's own store, made on first use with each person's display zone already chosen. */
function stores(engine, seeded) {
  const all = new Map();
  const of = (installId) => {
    if (!all.has(installId)) {
      const values = new Map();
      for (const who of PEOPLE) new MemoryStore(who, values).put('user', SETTINGS_KEY, encodeSettings({ displayZone: { kind: 'fixed', zone: ZONE } }));
      all.set(installId, values);
    }
    return all.get(installId);
  };
  if (seeded) {
    new MemoryStore('carol', of('design')).put('scope', 'cal/event/planning', engine.encodeEvent(event({ id: 'planning', origin_node: WORKSPACE_ROOT_ID, author: 'carol', title: 'Sprint planning', when: once('2024-07-16T14:00:00Z', '2024-07-16T15:00:00Z') })));
    new MemoryStore('carol', of('with-carol')).put('scope', 'cal/event/lunch', engine.encodeEvent(event({ id: 'lunch', origin_node: WORKSPACE_ROOT_ID, author: 'carol', title: 'Lunch with carol', when: once('2024-07-17T16:00:00Z', '2024-07-17T17:00:00Z') })));
  }
  window.__calendarKeys = () => [...all].flatMap(([id, values]) => [...values.keys()].map((k) => `${id}#${k}`));
  window.__calendarEvent = (key) => { const [id, k] = key.split('#'); return engine.decodeEvent(all.get(id).get(k)); };
  return of;
}

/**
 * The page runtime's seam: binding an install hands out a glue instance over that install's store.
 * @returns {import('@/components/office/app-zone/app-zone-environment').AppZoneRuntime}
 */
function runtimeOver(storeOf) {
  const counts = { open: 0, most: 0 };
  window.__bindings = () => ({ ...counts });
  const refuse = () => { throw new Error('nothing here mounts a canvas'); };
  return {
    mount: refuse, mountPane: refuse, mountPage: refuse,
    bindGlue: (tab) => {
      counts.open += 1;
      counts.most = Math.max(counts.most, counts.open);
      const page = oneWindow(new MemoryStore(tab.me, storeOf(tab.install.id)).port());
      const instance = glueInstance({
        appId: CALENDAR_APP_ID, ports: { storage: page.storage, nodes: treeNodesPort('Workspace', () => ({})) },
        held: new Set(['storage.user', 'storage.scope', 'nodes.read']), policy: { ...STANDARD_HOST_POLICY, serverCallsPerSecond: 100_000 },
        limits: { topics: null, p2p: null }, clock: PAGE_CLOCK, wallNow: PAGE_CLOCK.now, pageUrl: window.location.href, storageChanges: page.ownChanges,
      });
      let closed = false;
      /** @type {import('@/components/office/app-zone/app-zone-environment').GlueBound} */
      const bound = { kind: 'bound', instance };
      return { ready: Promise.resolve(bound), close: async () => { if (!closed) { closed = true; counts.open -= 1; } } };
    },
  };
}

/**
 * @typedef {object} World
 * @property {FakeAppsKernel} kernel
 * @property {import('@/components/office/app-zone/app-zone-environment').AppZoneRuntime} runtime
 * @property {import('@/components/office/app-zone/app-zone-environment').ZoneDataPort} data
 * @property {ReturnType<typeof zoneClaims>} claims
 */

/**
 * `column`: null draws the chat's Calendar; otherwise the Calendar column, `asks` whether its workspace install waits on alice's OK.
 * @param {{ seeded: boolean, column?: { asks: boolean } | null }} props
 */
function Chat({ seeded, column = null }) {
  const columnAsks = column === null ? null : column.asks;
  const [world, setWorld] = useState(/** @type {World | null} */ (null));
  const [me, setMe] = useState('alice');
  useEffect(() => {
    glue.default({ module_or_path: wasmUrl }).then(() => {
      const engine = new CalendarEngine(glue, intlOffsetAt());
      const kernel = new FakeAppsKernel({ me: 'alice', visible: [CALENDAR], hidden: [], installs: [...(columnAsks === null ? [] : [workspaceInstall(columnAsks)]), ...(seeded ? CHAT_INSTALLS : [])], permissions: HELD, disabled: new Set() });
      window.__installs = () => kernel.world.installs.map((i) => i.scope);
      setWorld({ kernel, runtime: runtimeOver(stores(engine, seeded)), data: zoneDataFrom(kernel), claims: zoneClaims() });
    });
  }, [seeded, columnAsks]);
  const request = useAppsModalRequest();
  if (world === null) return <p>Loading the calendar</p>;
  const reload = () => setWorld((w) => (w === null ? w : { ...w, data: zoneDataFrom(w.kernel) }));
  // The page reads the installs again when an install changes (AppZonePage.tsx, on `workspace:apps`).
  const transport = { request: async (r, isOurs) => { const a = await world.kernel.request(r, isOurs); if (typeof r === 'object' && 'Install' in r) reload(); return a; } };
  /** @type {import('@/components/office/app-zone/app-zone-environment').ZoneDataPort} */
  // The page reads its installs again after an install changes (AppZonePage.tsx, on `workspace:apps`); here, after the fake's answer.
  const data = { ...world.data, install: async (choice) => { const r = await world.data.install(choice); reload(); return r; }, uninstall: async (id, purge) => { const r = await world.data.uninstall(id, purge); reload(); return r; } };
  /** @type {import('@/components/office/app-zone/app-zone-environment').AppZoneEnvironment} */
  const env = { nodeId: WORKSPACE_ROOT_ID, me, ancestors: [], mayInstall: 'yes', managesApps: 'no', data, reload, runtime: world.runtime, openLink: () => {}, linkUrl: () => '', copyText: async () => {}, ...world.claims };
  const viewer = { me: 'alice', rootId: WORKSPACE_ROOT_ID, nodeId: null, chat: request?.kind === 'chat' ? request.chat : null, nodeName: () => null, ancestors: () => [], authority: { holds: (p) => (HELD.has(p) ? 'yes' : 'no') }, reach: () => ({ people: 3, pagesBelow: 0 }), members: PEOPLE, serverAddress: null, origin: window.location.origin };
  const state = workspaceState({ nodes: {}, members: Object.fromEntries(PEOPLE.map((p) => [p, member(p)])), workspace: { id: 'w', name: 'Workspace', metadata: new Uint8Array() } });
  return (
    <WorkspaceContext.Provider value={{ state }}>
      {/* min-w-0: the harness root is a flex row; without it this column would grow to its content's width. */}
      <main className="mx-auto w-full min-w-0 max-w-6xl">
        {seeded && me === 'alice' && <button type="button" className="m-[16px] h-[44px] rounded-xl border border-control-border px-[16px]" data-testid="harness-as-bob" onClick={() => setMe('bob')}>Open as bob</button>}
        <AppZoneContext.Provider value={env}>
          {columnAsks === null
            ? <ChatCalendarHere key={me} chat={me === 'alice' ? DESIGN : AS_BOB} me={me} narrow={false} />
            // The column's own box where the app shows a column, the sheet's where it shows a sheet (CalendarSideHost.tsx).
            : <aside aria-label="Calendar" data-testid="calendar-side" className={window.innerWidth >= SIDE_COLUMN_MIN_PX ? `${SIDE_COLUMN_CLASS} h-[800px]` : `${SIDE_SHEET_CLASS} h-[800px]`}><CalendarSideHere me={me} /></aside>}
        </AppZoneContext.Provider>
      </main>
      {request !== null && <AppsModal open onOpenChange={(open) => { if (!open) closeAppsModal(); }} request={request} deps={{ transport, fetchText: async () => JSON.stringify({ format: 1, catalogue_version: 1, entries: [] }), clock: browserClock }} viewer={viewer} />}
    </WorkspaceContext.Provider>
  );
}


const LONG_PEER = 'file_alice_1794760367429';

/** The direct chat's header as the chat shows it, with its way into the chat's Calendar beside files and settings. */
function Header() {
  const state = workspaceState({ nodes: {}, members: { me: member('me') }, currentUser: { id: 'me', username: 'me', name: 'Me' }, workspace: { id: 'w', name: 'Workspace', metadata: new Uint8Array() } });
  return (
    <MemoryRouter>
      <TooltipProvider>
        <WorkspaceContext.Provider value={{ state }}>
          <PermissionsProvider>
          <P2PChatHeader
            peerName={LONG_PEER} peerUsername={LONG_PEER} peerPresence={null} peerTyping={false} isConnected isRegistered paused={false}
            connectionRoute={{ path: 'server_relay', upgrading: false }} supervisor={null}
            onSettingsClick={() => {}} onOpenFiles={() => {}} onShare={() => {}}
            calendar={<ChatCalendarButton chat={{ kind: 'peer_chat', peer: LONG_PEER }} chatName={LONG_PEER} />}
            call={{ canCall: true, inCall: false, capability: { supported: true }, onStartCall: () => {}, onLeave: () => {} }}
          />
          </PermissionsProvider>
        </WorkspaceContext.Provider>
      </TooltipProvider>
    </MemoryRouter>
  );
}

export const CALENDAR_CHAT_SCENARIOS = {
  'calendar-chat': () => <Chat seeded />,
  'calendar-chat-absent': () => <Chat seeded={false} />,
  'calendar-chat-header': () => <Header />,
  'calendar-column': () => <Chat seeded column={{ asks: false }} />,
  'calendar-column-asks': () => <Chat seeded={false} column={{ asks: true }} />,
};
