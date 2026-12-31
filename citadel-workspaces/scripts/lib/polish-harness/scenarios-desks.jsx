/**
 * Several desktops and the organisation: the real Desktop, over the real store in a Map that
 * outlives the page in sessionStorage (so a reload reads what was kept), and trees the scenario supplies.
 */
import { useMemo } from 'react';
import { Desktop } from '@/components/desktop/Desktop';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { deskStore } from '@/lib/desktop/desk-store';
import { keptDeskRecord } from '@/lib/desktop/desk-codec';
import { EMPTY_DESK } from '@/lib/desktop/window-types';
import { EMPTY_STRIP } from '@/lib/desktop/strip';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { APPS, Board } from './scenarios-desktop.jsx';

/** @typedef {import('@/lib/desktop/desk-map').MapNode} MapNode */
/** @param {[string, string | null, string, string][]} rows @returns {Map<string, MapNode>} */
const treeOf = (rows) => new Map(rows.map(([id, parent, name, kind]) => [id, { id, name, kind, parent, children: rows.filter((r) => r[1] === id).map((r) => r[0]) }]));
const SMALL = treeOf([
  ['hw', null, 'Halden Works', 'Workspace'], ['ops', 'hw', 'Operations', 'Office'], ['studio', 'hw', 'Design studio', 'Office'], ['people', 'hw', 'People and pay', 'Office'],
  ['room', 'ops', 'Incident desk', 'Room'], ['cap', 'ops', 'Capacity room with a long name nobody shortened', 'Room'], ['night', 'room', 'Night shift', 'Room'], ['brand', 'studio', 'Brand', 'Room'], ['type', 'studio', 'Typefaces', 'Room'],
]);
const LARGE = treeOf([['hw', null, 'Halden Works', 'Workspace'], ...Array.from({ length: 10 }, (_, i) => /** @type {[string, string | null, string, string][]} */ ([
  [`o${i}`, 'hw', `Office ${i + 1}`, 'Office'], ...Array.from({ length: 5 }, (_r, r) => /** @type {[string, string | null, string, string][]} */ ([[`o${i}r${r}`, `o${i}`, `Room ${i + 1}.${r + 1}`, 'Room'], ...Array.from({ length: 5 }, (_d, d) => /** @type {[string, string | null, string, string]} */ ([`o${i}r${r}d${d}`, `o${i}r${r}`, `Table ${i + 1}.${r + 1}.${d + 1}`, 'Room']))])).flat(),
])).flat()]);

const win = (/** @type {number} */ id, /** @type {import('@/lib/desktop/window-types').WindowApp} */ app, /** @type {number} */ x, /** @type {number} */ y) => ({ id, app, rect: { x, y, w: 520, h: 380 }, mode: /** @type {const} */ ('normal'), minimised: false });
const desk = (/** @type {ReturnType<typeof win>[]} */ ...windows) => ({ desk: { ...EMPTY_DESK, windows, nextId: windows.length + 1, focused: windows.length === 0 ? null : windows.length }, recents: [], folder: null, home: null });
/** Written before there were several desktops: no strip in it. */
const before = () => { const kept = /** @type {Record<string, unknown>} */ (keptDeskRecord({ style: { id: new URLSearchParams(window.location.search).get('look') ?? 'classic', plain: false }, themes: [], strip: EMPTY_STRIP, nodes: [{ node: 'room', at: 2, memory: desk(win(1, APPS[1].app, 420, 60)) }, { node: 'studio', at: 1, memory: desk(win(1, APPS[1].app, 60, 40), win(2, APPS[0].app, 640, 200)) }] })); delete kept.strip; return kept; };

const KEY = 'harness-desks';
const read = () => { const text = sessionStorage.getItem(KEY); return text === null ? before() : JSON.parse(text); };
const STORE = deskStore({ records: { keyOf: () => KEY, keys: async () => [KEY], get: async () => read(), put: async (_k, v) => { sessionStorage.setItem(KEY, JSON.stringify(v)); } }, locks: { run: (_n, work) => work() }, now: Date.now, report: (e) => { throw e; } });
const DENIED = 'people';
const ORG = { version: 'Version 0.0.0 (harness)', openAbout: null, mayRun: (/** @type {import('@/lib/desktop/window-types').WindowApp} */ app, /** @type {string} */ id) => app.kind !== 'app' || id !== DENIED,
  About: () => <div className="org-acts"><button type="button">Open its page</button><button type="button">Message</button><button type="button">Share this place</button><button type="button">New inside</button><button type="button">Who may do what</button></div> };
const folder = { storage: { kind: 'ready' }, exists: false, items: [], make: async () => undefined, rename: async () => undefined, duplicate: async () => undefined, remove: async () => undefined, read: async () => new Uint8Array() };
const MODEL = { list: { tabs: [], source: 'none' }, canConfigure: false, desktop: { open: true, show: () => undefined, close: () => undefined } };

function Desks({ tree, at }) {
  const ports = useMemo(() => ({ ...PAGE_DESK_PORTS, store: STORE, recentFiles: { ...PAGE_DESK_PORTS.recentFiles }, useMap: () => MAPS.get(tree), useFolder: () => folder, useOrg: () => ORG, Space: ({ children }) => <>{children}</>,
    appPane: (/** @type {string} */ id, /** @type {string} */ key) => <div data-testid="harness-app" data-key={key} className="h-full"><Board name={id} /></div>, filesPane: () => <p>Files</p> }), [tree]);
  // @ts-ignore -- the model's tab half is not this scenario's
  return <ConfirmDialogProvider><div style={{ height: '100dvh' }}><Desktop nodeId={at} account={7n} here={INSTALLS_UNKNOWN} reaching={NONE} model={MODEL} ports={ports} /></div></ConfirmDialogProvider>;
}
const NONE = [];
const MAPS = new Map([SMALL, LARGE].map((tree) => [tree, { node: (/** @type {string} */ id) => tree.get(id) ?? null, goTo: () => undefined }]));

export const DESKS_SCENARIOS = {
  'desks': () => <Desks tree={SMALL} at="room" />,
  'desks-large': () => <Desks tree={LARGE} at="hw" />,
};
