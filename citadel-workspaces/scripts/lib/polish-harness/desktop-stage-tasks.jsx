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

/** @returns {import('@/components/desktop/task-manager/task-ports').TaskPorts} */
const portsNow = () => {
  const [storage, heap] = [asked().get('storage'), asked().get('heap')];
  /** @type {import('@/lib/desktop/task-manager/pages').StorageNow} */
  const now = storage === 'waiting' ? { kind: 'waiting' } : storage === 'off' ? { kind: 'unmeasured', why: 'Server storage is turned off on this server.' } : { kind: 'is', used: 2.24 * GB, limit: 10 * GB };
  const read = { now, sizeOf: (/** @type {string} */ path) => SIZES.get(path) ?? null };
  return { ...PAGE_TASK_PORTS, heap: () => (heap === 'none' ? null : 212.4 * MB), apps: async (/** @type {readonly string[]} */ keys) => (asked().get('apps') === 'none' ? new Map() : new Map(keys.map((key, i) => [key, { installId: `i${i % 6}`, memory: (HELD[i] ?? 6.5) * MB, busyMs: 60_000 * (i + 1), cpu: USED[i] ?? 0.1, silentMs: asked().has('silent') && i === 3 ? 1400 : 0 }]))), useStorage: () => read };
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
