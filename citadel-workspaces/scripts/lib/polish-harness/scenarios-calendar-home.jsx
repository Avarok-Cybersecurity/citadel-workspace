/**
 * The Calendar as a member first meets it, on Platform (company > Platform, Design), over the
 * shipped engine, the real ports and gate and an in-memory store, installed for the workspace:
 * Platform's own events, Design's crit, Company's all-hands, and the viewer's private dentist visit
 * made on Design. Opened on Platform, the context view shows only Platform's; everything adds the
 * rest, each in its own colour. bob and carol are members to meet with. The guide row's folded
 * setting is this browser's own (IndexedDB), as the app keeps it. The store's keys and a decoder
 * are left on `window` for the checks; they are the harness's, never the app's.
 */
import { pinnedClock } from './pinned-clock.js';
import { useEffect, useState } from 'react';
import * as glue from '../../../vendor/calendar/calendar_glue.js';
import wasmUrl from '../../../public/calendar/calendar_glue_bg.wasm?url';
import { CalendarPane } from '@/components/calendar/CalendarPane';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { domainNode, workspaceState } from './workspace-state';
import { CalendarEngine } from '@/lib/calendar/engine/calendar-engine';
import { intlOffsetAt } from '@/lib/calendar/engine/intl-offsets';
import { calendarPorts } from '@/lib/calendar/ports';
import { deviceGuidePrefs } from '@/lib/calendar/guide/guide-prefs';
import { event, utc } from '@/lib/calendar/__tests__/event-fixture';
import { JULY_WEEK, VIEWER } from '@/lib/calendar/__tests__/placement-fixture';
import { MemoryStore } from '@/lib/calendar/__tests__/memory-store';
import { oneWindow } from '@/lib/citadel-apps/runtime/__tests__/one-window';
import { glueInstance } from '@/lib/citadel-apps/host/glue-instance';
import { STANDARD_HOST_POLICY } from '@/lib/citadel-apps/host/limits';
import { treeNodesPort } from '@/lib/citadel-apps/runtime/nodes-port';
import { encodeSettings, SETTINGS_KEY } from '@/lib/calendar/zones';
// The Calendar's stylesheet loads with it, as its entries (CalendarMount, the chat button) load it.
import '@/components/calendar/calendar.css';

const GUIDE_PREFS = deviceGuidePrefs();
const PAGE_CLOCK = pinnedClock();
const ZONE = 'America/New_York';
const TREE = {
  company: domainNode({ id: 'company', name: 'Company', parent_id: null, children: ['n1', 'n2'], metadata: new Uint8Array() }),
  n1: domainNode({ id: 'n1', name: 'Platform', parent_id: 'company', children: [], metadata: new Uint8Array() }),
  n2: domainNode({ id: 'n2', name: 'Design', parent_id: 'company', children: [], metadata: new Uint8Array() }),
};
/** A member as the workspace context holds one: only the names are read here. */
const member = (username) => ({ id: username, createdAt: 0, updatedAt: 0, username, displayName: username, isOnline: null, banned: false });
const MEMBERS = { [VIEWER]: member(VIEWER), bob: member('bob'), carol: member('carol') };
const once = (from, to) => ({ once: { start_ms: utc(from), end_ms: utc(to) } });

/**
 * The store with the kernel's StorageChanged beside it: a write to a page's stores is announced to
 * the writer's session too (storage_notice.rs), which is how the Calendar hears its own saves there.
 */
class NoticingStore extends MemoryStore {
  listeners = new Set();
  put(backend, key, value) {
    super.put(backend, key, value);
    if (typeof backend === 'object' && ('node' in backend || 'node_authored' in backend)) for (const l of this.listeners) l({ backend, key });
  }
  changes = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
}

/** `?fresh=1`: a calendar nobody has added an event to, over which the guide's row still stands. */
const FRESH = new URLSearchParams(location.search).get('fresh') === '1';

function seeded(engine) {
  const store = new NoticingStore(VIEWER);
  store.put('user', SETTINGS_KEY, encodeSettings({ displayZone: { kind: 'fixed', zone: ZONE } }));
  if (!FRESH) seedEvents(store, engine);
  return portsOver(store, engine);
}

function seedEvents(store, engine) {
  for (const e of JULY_WEEK) if (e.source === 'node') store.put({ node: { node_id: 'n1' } }, `cal/event/${e.event.id}`, engine.encodeEvent(e.event));
  store.put({ node: { node_id: 'n2' } }, 'cal/event/crit', engine.encodeEvent(event({ id: 'crit', origin_node: 'n2', title: 'Design crit', when: once('2024-07-17T15:00:00Z', '2024-07-17T16:00:00Z') })));
  store.put({ node: { node_id: 'company' } }, 'cal/event/allhands', engine.encodeEvent(event({ id: 'allhands', origin_node: 'company', title: 'Company all-hands', when: once('2024-07-18T16:00:00Z', '2024-07-18T17:00:00Z') })));
  // Made in Pacific time and read in Eastern, as the reported call was: its row shows the member's time alone.
  store.put({ node: { node_id: 'n1' } }, 'cal/event/pacific', engine.encodeEvent(event({ id: 'pacific', title: 'West coast sync', zone: 'America/Los_Angeles', when: once('2024-07-17T16:00:00Z', '2024-07-17T16:30:00Z') })));
  store.put({ node: { node_id: 'n1' } }, 'cal/event/vendor', engine.encodeEvent(event({ id: 'vendor', title: 'Vendor sync', body: 'Bring the numbers. Join at https://meet.google.com/abc-defg-hij', hosts: [VIEWER, 'bob'], when: once('2024-07-16T18:00:00Z', '2024-07-16T19:00:00Z') })));
  store.put('user', 'cal/private/dentist', engine.encodeEvent(event({ id: 'dentist', origin_node: 'n2', author: VIEWER, title: 'Dentist', visibility: 'private', when: once('2024-07-19T14:00:00Z', '2024-07-19T15:00:00Z') })));
}

function portsOver(store, engine) {
  // The member's own-store writes are heard as the page hears them (one-window.ts).
  const page = oneWindow(store.port());
  window.__calendarKeys = () => [...store.values.keys()];
  window.__calendarEvent = (key) => engine.decodeEvent(store.values.get(key));
  return calendarPorts(glueInstance({
    appId: 'net.avarok.calendar', ports: { storage: page.storage, nodes: treeNodesPort('Workspace', () => TREE) },
    held: new Set(['storage.user', 'storage.node', 'storage.node.authored', 'nodes.read']),
    policy: { ...STANDARD_HOST_POLICY, serverCallsPerSecond: 100_000 }, limits: { topics: null, p2p: null }, clock: PAGE_CLOCK, wallNow: PAGE_CLOCK.now, pageUrl: window.location.href, storageChanges: (listener) => { const offOwn = page.ownChanges(listener); const offKernel = store.changes(listener); return () => { offOwn(); offKernel(); }; },
  }));
}

function Home() {
  const [ready, setReady] = useState(/** @type {{ engine: CalendarEngine, ports: import('@/lib/calendar/ports').CalendarPorts } | null} */ (null));
  useEffect(() => {
    glue.default({ module_or_path: wasmUrl }).then(() => {
      const engine = new CalendarEngine(glue, intlOffsetAt());
      setReady({ engine, ports: seeded(engine) });
    });
  }, []);
  if (ready === null) return <p>Loading the calendar</p>;
  const state = workspaceState({ nodes: TREE, members: MEMBERS, workspace: { id: 'w', name: 'Workspace', metadata: new Uint8Array(), acceptedDomains: [] } });
  return (
    <WorkspaceContext.Provider value={{ state }}>
      <main className="mx-auto max-w-6xl">
        <CalendarPane ports={ready.ports} engine={ready.engine} nodeId="n1" me={VIEWER} displayZone={ZONE} deviceZone={ZONE} held={new Set()} mayEditNode installs={[{ scope: 'Workspace' }]} guidePrefs={GUIDE_PREFS} readChat={null} />
      </main>
    </WorkspaceContext.Provider>
  );
}

export const CALENDAR_HOME_SCENARIOS = {
  'calendar-home': () => <Home />,
};
