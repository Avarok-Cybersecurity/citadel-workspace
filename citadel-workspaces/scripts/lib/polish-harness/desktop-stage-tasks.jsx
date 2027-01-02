/**
 * The Task Manager over made-up desktops: the shipped view, sampler and page ports, with only the
 * person's storage and the page's memory stood in for (a server and a browser say those). The agent
 * is scenarios-about.jsx's, asked for its readings as the app asks it.
 * `?storage=` is `off` or `waiting`; `?heap=none` is a browser that does not say; `?apps=none` are apps in no worker; `?silent` has one that does not answer; `?many` is forty more apps, `?alone` none.
 */
import { useMemo, useState } from 'react';
import { TaskManager } from '@/components/desktop/task-manager/TaskManager';
import { PAGE_TASK_PORTS } from '@/components/desktop/task-manager/task-ports-page';
import { cardOf } from '@/lib/desktop/suspended/suspended';

/** @typedef {import('@/components/desktop/desk-entries').DeskEntry} DeskEntry */
/** @typedef {import('@/components/desktop/task-manager/task-desk').RunningApp} RunningApp */
const [MB, GB] = [1024 ** 2, 1024 ** 3];
const at = (/** @type {number} */ h, /** @type {number} */ m) => new Date(2027, 0, 1, h, m).getTime();
/** What the workers of the six apps say they hold; one the stage opens more of says the last. */
const HELD = [72.5, 54, 96, 38.5, 18, 6.5];
/** And what their calls take of one core, in percent. */
const USED = [6.3, 12.6, 41, 1.2, 0.8, 0.1];
const SIZES = new Map([['/Technology/Budget 2027.cdoc', 6.2 * MB], ['/Technology/analytical-engine-notes-final-v3.pdf', 24 * MB]]);
/** What is counted of this page, each round: for the checks, which cannot see a request that is never made. */
const asked = () => new URLSearchParams(window.location.search);

/** The computers that work for two of the apps, as those apps report them; `?work=` is `none` or `gone`, or else they are. */
const NAMES = new Map([['jamila', 'Jamila Aziz'], ['pedro', 'Pedro Almeida-Castellanos']]);
const nameOf = (/** @type {string} */ username) => NAMES.get(username) ?? null;
const TAKEN = new Set();
/** @param {string | null} username @param {number} busyMs @param {Partial<import('@/lib/citadel-apps/host/work-ledger').HostWork>} over */
const host = (username, busyMs, over) => { const key = username === null ? 'server' : `member:${username}`; const one = { key, username, running: 0, stopping: 0, done: 0, checked: 0, wrong: 0, lost: 0, taken: 0, sent: 0, received: 0, busyMs, awayForMs: null, ...over }; return TAKEN.has(key) ? { ...one, running: 0, taken: one.running } : one; };
function workOf(/** @type {number} */ i) {
  const how = asked().get('work');
  if (i === 3) return { handsOut: true, work: null };
  if (i !== 2 && i !== 1) return { handsOut: false, work: null };
  if (how === 'none') return { handsOut: true, work: { waiting: 0, here: 8, hosts: [] } };
  const gone = how === 'gone';
  return { handsOut: true, work: i === 1 ? { waiting: 0, here: 0, hosts: [host('pedro', 87_000, { running: 1, done: 6, sent: 2.4 * MB, received: 0.9 * MB, checked: 6, wrong: gone ? 1 : 0 })] }
    : { waiting: 15, here: 1, hosts: [host('jamila', 143_000, { running: 4, done: 14, checked: 14, sent: 18.2 * MB, received: 6.1 * MB }), host('v1', 79_400, { running: 3, done: 8, checked: 8, sent: 10.4 * MB, received: 3.4 * MB }),
      host('v2', 47_600, { running: gone ? 0 : 1, done: 5, checked: gone ? 0 : 3, lost: gone ? 1 : 0, awayForMs: gone ? 60_000 : null, sent: 6 * MB, received: 2.1 * MB }), host(null, 79_400, { running: 3, done: 11, sent: 9.8 * MB, received: 3.3 * MB })] } };
}

/** @returns {import('@/components/desktop/task-manager/task-ports').TaskPorts} */
const portsNow = () => {
  const [storage, heap] = [asked().get('storage'), asked().get('heap')];
  /** @type {import('@/lib/desktop/task-manager/pages').StorageNow} */
  const now = storage === 'waiting' ? { kind: 'waiting' } : storage === 'off' ? { kind: 'unmeasured', why: 'Server storage is turned off on this server.' } : { kind: 'is', used: 2.24 * GB, limit: 10 * GB };
  const read = { now, sizeOf: (/** @type {string} */ path) => SIZES.get(path) ?? null };
  return { ...PAGE_TASK_PORTS, heap: () => (heap === 'none' ? null : 212.4 * MB), apps: async (/** @type {readonly string[]} */ keys) => (asked().get('apps') === 'none' ? new Map() : new Map(keys.map((key, i) => [key, { installId: `i${i % 6}`, memory: (HELD[i] ?? 6.5) * MB, busyMs: 60_000 * (i + 1), cpu: USED[i] ?? 0.1, silentMs: asked().has('silent') && i === 3 ? 1400 : 0, ...workOf(i) }]))), useStorage: () => read, useNames: () => nameOf, stopWork: (key, hosts) => { for (const h of hosts) TAKEN.add(h); document.documentElement.dataset.stopped = `${document.documentElement.dataset.stopped ?? ''}${key}=${hosts.join('+')};`; } };
};

/** @param {{ apps: readonly DeskEntry[] }} props */
export function TaskStage({ apps }) {
  const ports = useMemo(portsNow, []);
  const [did, setDid] = useState('');
  const said = (/** @type {string} */ what) => () => setDid(what);
  /** @returns {RunningApp} */
  const one = (/** @type {DeskEntry} */ entry, /** @type {string} */ open, /** @type {number} */ openedAt, /** @type {Partial<RunningApp>} */ over = {}) => ({ key: `desktop:${entry.name}:${open}`, app: entry.name, open, elsewhere: null, openedAt, suspends: true, entry, file: null, show: said(`show ${open}`), close: () => { setGone((all) => [...all, `desktop:${entry.name}:${open}`]); setDid(`close ${open}`); }, suspend: said(`suspend ${open}`), ...over });
  const [gone, setGone] = useState(/** @type {readonly string[]} */ ([]));
  const [calendar, kanban, work, board, white, long] = apps;
  const running = asked().has('alone') ? [] : [
    one(calendar, 'Budget 2027', at(9, 31), { file: '/Technology/Budget 2027.cdoc' }), one(kanban, 'Sprint board', at(9, 3)), one(work, 'Bridge model', at(9, 26), { suspends: false }),
    one(board, 'Site visit', at(9, 14), { elsewhere: 'Halden Works' }), one(white, 'Supplier letter', at(9, 40), { file: '/Technology/analytical-engine-notes-final-v3.pdf' }), one(long, 'The second look back at the first half of the year, with everyone', at(9, 2)),
    ...(asked().has('many') ? Array.from({ length: 40 }, (_, i) => one(apps[i % apps.length], `Window ${i + 1}`, at(10, i))) : []),
  ];
  const left = (/** @type {string} */ id, /** @type {DeskEntry} */ app, /** @type {string} */ title, /** @type {string} */ tooltip, /** @type {number} */ since, /** @type {number} */ size, /** @type {readonly string[]} */ versions = ['1.0.0']) => {
    /** @type {import('@/lib/desktop/suspended/suspended').SuspendedEntry} */
    const entry = { id, place: { desk: 'room', id: 90 }, appId: app.app.kind === 'app' ? app.app.appId : '', appName: app.name, appVersion: '1.0.0', file: null, title, tooltip, kept: { version: 1, bytes: new Uint8Array(size) }, at: since, rect: { x: 60, y: 40, w: 480, h: 320 }, mode: 'normal', trouble: null };
    return { entry, app: { ...app, name: title }, card: cardOf(entry, { versions }) };
  };
  const suspended = asked().has('alone') ? [] : [left('offer', calendar, 'Offer letter', '4 changes not saved', at(9, 8), 212 * 1024), left('call', kanban, 'Call Pedro back', '1 line not saved', at(9, 12), 4096), left('old', board, 'Timer', 'Paused at 12:40', at(8, 51), 1024, [])];
  const dropped = (/** @type {{ id: string }} */ entry) => setGone((all) => [...all, entry.id]);
  const desk = {
    account: 7n, place: 'Incident desk', running: running.filter((r) => !gone.includes(r.key)), suspended: suspended.filter((b) => !gone.includes(b.entry.id)),
    resume: (/** @type {{ id: string, title: string }} */ entry) => { dropped(entry); setDid(`resume ${entry.title}`); }, drop: (/** @type {{ id: string, title: string }} */ entry) => { dropped(entry); setDid(`drop ${entry.title}`); }, save: () => setDid('save'), install: () => setDid('install'),
  };
  return <><TaskManager desk={desk} ports={ports} /><output hidden data-testid="tasks-did">{did}</output></>;
}
