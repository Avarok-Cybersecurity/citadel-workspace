/**
 * Several desktops and the organisation: the real Desktop, over the real store in a Map that
 * outlives the page in sessionStorage (so a reload reads what was kept), and trees the scenario supplies.
 */
import { useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Desktop } from '@/components/desktop/Desktop';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { deskStore } from '@/lib/desktop/desk-store';
import { keptDeskRecord } from '@/lib/desktop/desk-codec';
import { EMPTY_DESK } from '@/lib/desktop/window-types';
import { EMPTY_STRIP } from '@/lib/desktop/strip';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { WithAgent } from './scenarios-about.jsx';
import { APPS, Board } from './scenarios-desktop.jsx';
import { BAR_PORTS } from './desktop-stage-bar.jsx';

/** @typedef {import('@/lib/desktop/desk-map').MapNode} MapNode */
/** @param {[string, string | null, string, string][]} rows @returns {Map<string, MapNode>} */
const treeOf = (rows) => new Map(rows.map(([id, parent, name, kind]) => [id, { id, name, kind, parent, children: rows.filter((r) => r[1] === id).map((r) => r[0]) }]));
export const SMALL = treeOf([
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

/** Two places' desktops with files on them: a card and a window on one file here, a card of the same name there. */
const NOTE = { kind: /** @type {const} */ ('app'), appId: 'net.avarok.notepad' };
const card = (/** @type {number} */ id) => ({ id, key: 'file:Handover.note', appId: NOTE.appId, size: { c: 3, r: 2 } });
const withFiles = () => {
  const [here, there] = [desk(win(1, { ...NOTE, file: '/Desktop/Operations - Incident desk/Handover.note' }, 560, 200)), desk()];
  return /** @type {Record<string, unknown>} */ (keptDeskRecord({ style: { id: new URLSearchParams(window.location.search).get('look') ?? 'classic', plain: false }, themes: [],
    strip: { desks: [{ id: 'room', name: 'Incident desk', place: 'room', base: 'room', temporary: false, share: 'off' }, { id: 'studio', name: 'Design studio', place: 'studio', base: 'studio', temporary: false, share: 'off' }], current: 'room', page: 'room', next: 1, unseen: [] },
    nodes: [{ node: 'room', at: 2, memory: { ...here, desk: { ...here.desk, cards: [card(2)], icons: [{ key: 'file:Handover.note', cell: { c: 1, r: 0 } }], nextId: 3 } } }, { node: 'studio', at: 1, memory: { ...there, desk: { ...there.desk, cards: [card(1)], icons: [{ key: 'file:Handover.note', cell: { c: 1, r: 2 } }], nextId: 2, background: { id: 'dawn', calm: false } } } }] }));
};

export const KEY = 'harness-desks';
const read = () => JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
/** The start bar the address asks for (`bar`), kept in a record of its own as on a device. */
const BAR_KEY = `${KEY}#start-bar`;
const STORE = deskStore({ records: { keyOf: () => KEY, barKeyOf: () => BAR_KEY, keys: async () => [KEY], get: async (k) => (k === KEY ? read() : JSON.parse(sessionStorage.getItem(k) ?? 'null')), put: async (k, v) => { sessionStorage.setItem(k, JSON.stringify(v)); } }, locks: { run: (_n, work) => work() }, now: Date.now, report: (e) => { throw e; } });
const DENIED = 'people';
const ORG = { version: 'Version 0.0.0 (harness)', mayRun: (/** @type {import('@/lib/desktop/window-types').WindowApp} */ app, /** @type {string} */ id) => app.kind !== 'app' || id !== DENIED,
  About: () => <div className="org-acts"><button type="button">Open its page</button><button type="button">Message</button><button type="button">Share this place</button><button type="button">New inside</button><button type="button">Who may do what</button></div> };
/** What is in each desktop's folder; one nothing was put in is not there yet. @type {Map<string, string[]>} */
const IN = new Map([['/Desktop/Operations - Incident desk', ['Handover.note', 'budget.csv']], ['/Desktop/Design studio', []]]);
const none = async () => undefined;
const folderOf = (/** @type {string | null} */ path) => ({ at: path === null ? null : { account: 7n, path }, storage: { kind: 'ready' }, exists: IN.has(path ?? ''), items: (IN.get(path ?? '') ?? []).map((name) => ({ name, kind: 'file', path: `${path}/${name}` })), make: none, rename: none, duplicate: none, remove: none, read: async () => new Uint8Array() });
/** @type {Map<string | null, ReturnType<typeof folderOf>>} */
const FOLDERS = new Map();
/** One object per folder, as the page's hook gives. */
const useFolder = (/** @type {bigint} */ _account, /** @type {string | null} */ path) => FOLDERS.get(path) ?? FOLDERS.set(path, folderOf(path)).get(path);
const useOrg = (/** @type {unknown} */ _here, /** @type {() => void} */ openAbout) => useMemo(() => ({ ...ORG, openAbout }), [openAbout]);
/** @type {import('citadel-workspace-client-ts').AppInstall[]} */
const NONE = [];
const AppPane = (/** @type {string} */ id, /** @type {string} */ key, /** @type {import('@/components/desktop/desk-ports').PaneFile | null} */ on) => <div data-testid="harness-app" data-key={key} data-file={on?.path} className="h-full">{on === null ? <Board name={id} /> : <p className="p-[12px] text-[13px] leading-[1.6]">Maya has the pager until six. The north cooler was reset at 11:40 and holds; look at it again at two.</p>}</div>;
const MODEL = { list: { tabs: [], source: 'none' }, canConfigure: false, desktop: { open: true, show: () => undefined, close: () => undefined } };

/** `people`: who else is in its windows, and `reaching` the installs they are in by; `pane` what an app's window shows. */
export function Desks({ tree, at, kept = before, people = PAGE_DESK_PORTS.people, reaching = NONE, pane = AppPane }) {
  useState(() => {
    if (sessionStorage.getItem(KEY) !== null) return;
    sessionStorage.setItem(KEY, JSON.stringify(kept()));
    const bar = new URLSearchParams(window.location.search).get('bar');
    if (bar !== null) sessionStorage.setItem(BAR_KEY, JSON.stringify({ store_version: 1, bar }));
  });
  const ports = useMemo(() => ({ ...PAGE_DESK_PORTS, ...BAR_PORTS, store: STORE, recentFiles: { ...PAGE_DESK_PORTS.recentFiles }, useMap: () => MAPS.get(tree), useFolder, useOrg, people, Space: ({ children }) => <>{children}</>,
    appPane: pane, filesPane: () => <p>Files</p> }), [tree, people, pane]);
  // @ts-ignore -- the model's tab half is not this scenario's
  return <ConfirmDialogProvider><WithAgent><MemoryRouter><div style={{ height: '100dvh' }}><Desktop nodeId={at} account={7n} here={INSTALLS_UNKNOWN} reaching={reaching} model={MODEL} ports={ports} /></div></MemoryRouter></WithAgent></ConfirmDialogProvider>;
}
const MAPS = new Map([SMALL, LARGE].map((tree) => [tree, { node: (/** @type {string} */ id) => tree.get(id) ?? null, goTo: () => undefined }]));

export const DESKS_SCENARIOS = {
  'desks': () => <Desks tree={SMALL} at="room" />,
  'desks-files': () => <Desks tree={SMALL} at="room" kept={withFiles} />,
  'desks-large': () => <Desks tree={LARGE} at="hw" />,
};
