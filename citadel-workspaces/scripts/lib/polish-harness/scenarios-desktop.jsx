/**
 * A space's desktop, from md up and on a phone: the launcher, windows, the file browser.
 * The real surface, frames, taskbar, menu, launcher and file places, over the real window manager
 * (lib/desktop), and the real file explorer (scenarios-explorer.jsx) in the Files window; what a scenario supplies is what the app would: the apps that reach the space, what
 * was opened lately, the people a folder is shared with, and what an app's window shows.
 */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import DeskThemes from '@/components/desktop/themes/DeskThemes';
import { PaneScreen } from '@/components/shared/pane-screen';
import { LOOK_IDS, lookName } from '@/lib/desktop/looks/look-spec';
import { useDeskStyle } from '@/components/desktop/use-desk-style';
import { useStartBar } from '@/components/desktop/bars/use-start-bar';
import { barOf } from '@/lib/desktop/bars/kept-bar';
import { BAR_PORTS, START_BAR_KEY, stageDesks } from './desktop-stage-bar.jsx';
import { deskStore } from '@/lib/desktop/desk-store';
import { shelfThemes } from '@/lib/desktop/looks/shelf';
import { LookProvider } from '@/components/desktop/looks/look-context';
import { LookPicker } from '@/components/desktop/looks/LookPicker';
import { DeskSurface } from '@/components/desktop/looks/shell/DeskSurface';
import { PhoneDesk } from '@/components/desktop/looks/shell/PhoneDesk';
import { NOBODY } from '@/lib/desktop/people/window-people';
import { pathTo } from '@/lib/desktop/desk-map';
import { DeskPaper } from '@/components/desktop/looks/shell/DeskPaper';
import { DeskGround } from '@/components/desktop/looks/shell/DeskGround';
import { DeskPortsProvider } from '@/components/desktop/desk-ports';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import { suspendedOn, useStageWindows } from './desktop-stage-suspended.jsx';
import { Launcher } from '@/components/desktop/Launcher';
import { MY_FILES, folderPlace } from '@/lib/explorer/place';
import { AboutWindow } from '@/components/about/AboutWindow';
import { ABOUT_ENTRY, entryKey, FILES_ENTRY, LAUNCHER_ENTRY } from '@/components/desktop/desk-entries';
import { deskReducer } from '@/lib/desktop/window-reducer';
import { EMPTY_DESK, openAbout } from '@/lib/desktop/window-types';
import { DeskMarkOf } from '@/components/desktop/DeskMark';
import { useIsMobile } from '@/hooks/use-mobile';
import { inHome, NO_FILES, useStageGround } from './desktop-stage-ground.jsx';
import { BackgroundPicker } from '@/components/desktop/looks/BackgroundPicker';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WithAgent } from './scenarios-about.jsx';
import { HarnessExplorer } from './scenarios-explorer.jsx';
import { CALENDAR_PNG, KANBAN_PNG } from './fixtures-desk-icons.js';
// The app that comes with Citadel is drawn from the manifest it really ships, icon included.
import SYNCHRONIZED_WORK from '../../../../apps/first-party/synchronized-work/manifest.json';

/** @param {string} appId @param {string} name @param {string | null} [png] an icon of its own, as a listing carries one @returns {import('@/components/desktop/desk-entries').DeskEntry} */
const app = (appId, name, png = null) => ({ app: { kind: 'app', appId }, name, icon: png === null ? null : { png_base64: png, max_bytes: 65536n } });
const APPS = [app('net.avarok.calendar', 'Calendar', CALENDAR_PNG), app('com.acme.kanban', 'Kanban', KANBAN_PNG), app(SYNCHRONIZED_WORK.id, SYNCHRONIZED_WORK.name, SYNCHRONIZED_WORK.icon.png_base64), app('com.acme.incident-board', 'Incident board'), app('io.example.whiteboard', 'Whiteboard'), app('org.example.retro', 'Supercalifragilistic retrospectives')];
export { APPS };
const ENTRIES = [FILES_ENTRY, LAUNCHER_ENTRY, ...APPS];
/** @type {DeskAction[]} */
const NOTHING_MORE = [];
/** @type {readonly number[]} */
const NO_ASKS = [];
const MARK = <DeskMarkOf logo={{ type: 'initials', data: 'AC' }} />;

export const Board = ({ name }) => (
  <div className="grid h-full grid-cols-3 gap-[10px] bg-muted/40 p-[12px] text-[13px]" data-testid="desk-board">
    {['To do', 'Doing', 'Done'].map((column) => <div key={column} className="rounded-lg bg-card p-[10px]"><p className="mb-[8px] font-semibold">{column}</p><p className="rounded-md border border-border p-[8px]">{name}</p></div>)}
  </div>
);

/** An app that draws in a frame of its own: a document that would take the pointer for itself. */
const Framed = () => <iframe title="An app's frame" sandbox="allow-scripts" srcDoc="<p>An app</p>" className="h-full w-full border-0" data-testid="desk-framed" />;

/** @typedef {import('@/components/desktop/desk-entries').DeskEntry} DeskEntry */
/** @typedef {import('@/components/desktop/desk-entries').RecentTile} RecentTile */
/** @typedef {import('@/lib/desktop/window-types').DeskAction} DeskAction */
/** @typedef {import('@/lib/explorer/place').ExplorerPlace} ExplorerPlace */

/** The tree a scenario's desktop stands in: a workspace, two offices, the space itself and a room beside it. */
const TREE = {
  hw: { id: 'hw', name: 'Halden Works', kind: 'Workspace', parent: null, children: ['ops', 'studio'] },
  ops: { id: 'ops', name: 'Operations', kind: 'Office', parent: 'hw', children: ['room', 'cap'] },
  studio: { id: 'studio', name: 'Design studio', kind: 'Office', parent: 'hw', children: [] },
  room: { id: 'room', name: 'Incident desk', kind: 'Room', parent: 'ops', children: [] },
  cap: { id: 'cap', name: 'Capacity room with a long name nobody shortened', kind: 'Room', parent: 'ops', children: [] },
};
const PATH = pathTo('room', (/** @type {string} */ id) => TREE[id] ?? null);
const ONE = new Set(['room']);
/** Nobody else is in any window here: who is, is scenarios-window-people.jsx's. */
const ALONE = { get: () => NOBODY, subscribe: () => () => undefined };
const QUIET = { now: null, say: () => undefined };
/** The page's ports, without its tree: a scenario supplies its own. */
const nodeOf = (/** @type {string} */ id) => TREE[id] ?? null;
const HARNESS_PORTS = { ...PAGE_DESK_PORTS, ...BAR_PORTS, useMap: () => ({ node: nodeOf, goTo: () => undefined }) };
/** The look a scenario is drawn in: `?look=`, the first one when the address names none. */
/**
 * The style kept for the scenario's person: the real desk store over a Map, holding what the address asks for
 * (`look`, `plain`, or `deskTheme`, one of the shelf's by id; `bar`, a start bar's id, written as kept whatever it is; `theme` is the harness's light or dark). null until it is kept, as on a first read.
 */
function useKeptStyle() {
  const [port, setPort] = useState(/** @type {{ style: import('@/lib/desktop/desk-store').StylePort, bar: import('@/lib/desktop/desk-store').BarPort } | null} */ (null));
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search);
    const records = new Map();
    /** What is kept as the start bar, written on the page for a check to read: the record itself, not what is drawn. */
    const said = () => { document.documentElement.dataset.deskKeptBar = records.get(START_BAR_KEY)?.bar ?? ''; };
    const store = deskStore({ records: { keyOf: (a) => `k${a.toString()}`, barKeyOf: () => START_BAR_KEY, keys: async () => [...records.keys()], get: async (k) => records.get(k), put: async (k, v) => { records.set(k, v); said(); } }, locks: { run: (_name, work) => work() }, now: Date.now, report: (e) => { throw e; } });
    const kept = store.styleOf(7n);
    if (asked.has('bar')) records.set(START_BAR_KEY, { store_version: 1, bar: asked.get('bar') });
    said();
    const theme = shelfThemes().find((t) => t.theme.id === asked.get('deskTheme'))?.theme;
    const seeded = theme === undefined ? kept.save({ id: asked.get('look') ?? 'classic', plain: asked.has('plain') }) : kept.install(theme, true);
    void seeded.then(() => setPort({ style: kept, bar: store.barOf(7n) }));
  }, []);
  return port;
}

/**
 * `desks`: how many desktops the bar is told of (one is really there); `asks`: the windows that ask a name for a new file.
 * @param {{ open: DeskEntry[], desks?: number, asks?: readonly number[], filesAt?: ExplorerPlace, rows?: number, then?: DeskAction[], mayAddTabs?: boolean, height?: string, onStore?: () => void, ground?: import('./desktop-stage-ground.jsx').StageFiles, suspended?: readonly import('@/lib/desktop/suspended/suspended').SuspendedEntry[] }} props
 */
function Desk({ open, desks = 1, asks = NO_ASKS, filesAt = MY_FILES, rows = 0, then = NOTHING_MORE, mayAddTabs = true, height = '100dvh', onStore = () => undefined, ground: files = NO_FILES, suspended = [] }) {
  const phone = useIsMobile();
  const [area, setArea] = useState(/** @type {import('@/lib/desktop/window-types').Area | null} */ (null));
  const [state, setState] = useState(EMPTY_DESK);
  const [seeded, setSeeded] = useState(false);
  const dispatch = useCallback((/** @type {DeskAction} */ action) => setState((s) => deskReducer(s, action, area ?? { w: 390, h: 700 })), [area]);
  if (area !== null && !seeded) { setSeeded(true); open.forEach((entry) => dispatch({ kind: 'open', app: entry.app, reuse: false })); then.forEach(dispatch); }
  const entryFor = (/** @type {import('@/lib/desktop/window-types').WindowApp} */ a) => a.kind === 'about' ? ABOUT_ENTRY : ENTRIES.find((e) => entryKey(e) === entryKey({ app: a, name: '', icon: null })) ?? LAUNCHER_ENTRY;
  const entryOf = (/** @type {import('@/lib/desktop/window-types').DeskWindow} */ win) => entryFor(win.app);
  const onOpen = (/** @type {DeskEntry} */ entry) => dispatch({ kind: 'open', app: entry.app, reuse: true });
  const tile = (/** @type {DeskEntry} */ entry) => /** @type {RecentTile} */ ({ key: entry.name, name: entry.name, about: null, icon: { kind: 'entry', entry }, open: () => onOpen(entry) });
  const doc = (/** @type {string} */ name, /** @type {string} */ about) => /** @type {RecentTile} */ ({ key: `file:${name}`, name, about, icon: { kind: 'file', fileName: name }, open: () => onOpen(FILES_ENTRY) });
  const recents = [doc('Quarterly plan.cdoc', 'your files'), tile(APPS[1]), doc('analytical-engine-notes-final-v3.pdf', 'shared with Ada Lovelace'), tile(FILES_ENTRY), tile(APPS[0])];
  const launcher = { recents, apps: [FILES_ENTRY, ...APPS], appsKnown: true, onOpen, onStore, addTabFor: (/** @type {DeskEntry} */ entry) => (mayAddTabs && entry.app.kind === 'app' && entry.name !== 'Calendar' ? () => undefined : null) };
  const content = (/** @type {import('@/lib/desktop/window-types').DeskWindow} */ win) => (win.app.kind === 'launcher' ? <Launcher {...launcher} onStyle={() => setChoosing(true)} /> : win.app.kind === 'about' ? <AboutWindow /> : win.app.kind === 'files' ? <HarnessExplorer start={filesAt} rows={rows} space={nodeOf} /> : entryOf(win).name === 'Whiteboard' ? <Framed /> : <Board name={entryOf(win).name} />);
  const port = useKeptStyle();
  const { look, chosen: style, themes, choose: setStyle } = useDeskStyle(port?.style ?? null);
  const startBar = useStartBar(port?.bar ?? null);
  const [choosing, setChoosing] = useState(false);
  const [went, setWent] = useState('');
  const inUse = useMemo(() => (look === null ? null : { spec: look.spec, plain: style.plain }), [look, style.plain]);
  const onPlace = (/** @type {string} */ place) => { if (place === 'all-apps') onOpen(LAUNCHER_ENTRY); if (place === 'files' || place === 'network') onOpen(FILES_ENTRY); if (place === 'style') setChoosing(true); if (place === 'background') setBacking(true); };
  const [backing, setBacking] = useState(false);
  const { ground, picture, opened } = useStageGround({ files, state, area, phone, dispatch, entries: ENTRIES, onOpen, onPlace, tabFor: launcher.addTabFor, backing });
  const withStyle = { ...launcher, onStyle: () => setChoosing(true) };
  const screen = useContext(PaneScreen);
  const [share, setShare] = useState(/** @type {import('@/lib/desktop/strip').ShareMode} */ (new URLSearchParams(window.location.search).has('shared') ? 'read' : 'off'));
  const sharing = { mode: share, set: setShare };
  const bar = { screen, sharing, ground: () => ({ rows: ground.groundRows, run: (/** @type {import('@/lib/desktop/desk-actions').GroundDo} */ what) => ground.run(what, null) }), look: style.id, looks: LOOK_IDS.map((id) => ({ id, name: lookName(id) })), onLook: (/** @type {string} */ id) => setStyle({ ...style, id }), onAppPage: (/** @type {string} */ id) => setWent(`app:${id}`) };
  /** One desktop is there and no other: several that work are scenarios-desks.jsx's. */
  const strip = { desks: stageDesks(desks, sharing.mode === 'read'), current: 'room', full: desks === 1, drawn: ONE, windows: state.windows.map((win, z) => ({ key: `room#${win.id}`, desk: 'room', slot: 0, win, z })), act: () => undefined, near: () => undefined, front: null, carry: () => undefined, dispatchOn: () => dispatch,
    ground: () => <><DeskPaper background={ground.background} picture={ground.picture} />{area !== null && (phone || look?.spec.backdrop.icons) && <DeskGround ground={ground} phone={phone} />}</> };
  const shell = { bar, state, area, onArea: setArea, dispatch, entryOf, entryFor, entries: ENTRIES, recents, onOpen, launcher: withStyle, personName: 'Maya Lindqvist', mark: MARK, now: new Date(2027, 0, 1, 13, 42).getTime(), startBar, content, onPlace, path: PATH, onDesk: setWent, strip, notice: QUIET, organisation: () => null, peopleIn: () => ALONE, ...useStageWindows({ entries: suspended, entryFor, dispatch, asks: seeded ? asks : NO_ASKS, windows: state.windows }) };
  return (
    <div className="bg-background" style={{ height, width: '100%' }}>
      <DeskPortsProvider value={HARNESS_PORTS}>
        {look !== null && inUse !== null && (
          <LookProvider value={inUse}>
            {phone ? <PhoneDesk shell={shell} /> : <DeskSurface shell={shell} look={look} />}
            <BackgroundPicker open={backing} onOpenChange={setBacking} chosen={state.background} onChoose={(to) => dispatch({ kind: 'background', to })} picture={picture} bar={startBar.chosen} />
          </LookProvider>
        )}
        <LookPicker open={choosing} onOpenChange={setChoosing} chosen={style} themes={themes} onChoose={setStyle} bar={startBar.chosen} onBar={startBar.choose} onMore={() => setWent('themes')} />
      </DeskPortsProvider>
      <output hidden data-testid="desk-state">{JSON.stringify(state)}</output>
      <output hidden data-testid="desk-went">{went}</output>
      <output hidden data-testid="desk-opened">{opened}</output>
    </div>
  );
}

/** The desktop with the page's question dialog over it, as App.tsx has it. */
export const Stage = (/** @type {Parameters<typeof Desk>[0]} */ props) => <ConfirmDialogProvider><Desk {...props} /></ConfirmDialogProvider>;

/** The App Store's desktop themes on their own, over the same kept style. */
function Themes() {
  const port = useKeptStyle();
  return <div className="bg-background p-[16px]">{port !== null && <DeskThemes port={port.style} bar={barOf(new URLSearchParams(window.location.search).get('bar'))} />}</div>;
}

export const DESK_LAUNCHER = LAUNCHER_ENTRY;
/** @param {import('@/lib/desktop/window-types').Rect} rect @param {number} id @returns {DeskAction[]} */
const sized = (id, rect) => [{ kind: 'resize', id, rect }];
/** @param {bigint} cid */
const withPeer = (cid) => folderPlace({ kind: 'peer', cid }, '/');
const mine = (/** @type {string} */ path) => folderPlace({ kind: 'server' }, path);

const FILES_ON_IT = [inHome('Plans', 'folder'), inHome('Quarterly plan.cdoc'), inHome('analytical-engine-notes-final-v3.pdf'), inHome('Site photo.png'), inHome('budget.csv')];
/** The background the address asks for: `?background=dawn`, `&calm`. @returns {DeskAction[]} */
const asked = () => { const q = new URLSearchParams(window.location.search); const id = q.get('background'); return id === null ? [] : [{ kind: 'background', to: { id: /** @type {import('@/lib/desktop/window-types').BackgroundId} */ (id), calm: q.has('calm') } }]; };

export const DESKTOP_SCENARIOS = {
  'desk-suspended': () => <Stage open={[APPS[1]]} then={[...asked()]} suspended={suspendedOn(APPS[0].app.kind === 'app' ? APPS[0].app.appId : '')} ground={{ items: FILES_ON_IT }} />,
  'desk-ground': () => <Stage open={[]} then={asked()} ground={{ items: FILES_ON_IT }} />,
  'desk-ground-creates': () => <Stage open={[]} then={asked()} ground={{ items: FILES_ON_IT, creates: true }} />,
  'desk-ground-refused': () => <Stage open={[]} ground={{ items: [inHome('budget.csv')], creates: true, off: 'Server storage is turned off on this server.' }} />,
  'desk-ground-window': () => <Stage open={[APPS[1]]} then={[...sized(1, { x: 420, y: 90, w: 560, h: 400 }), ...asked()]} ground={{ items: FILES_ON_IT }} />,
  'desk-themes': () => <Themes />,
  'desk-launcher': () => <Stage open={[LAUNCHER_ENTRY]} />,
  'desk-launcher-member': () => <Stage open={[LAUNCHER_ENTRY]} mayAddTabs={false} />,
  'desk-two-windows': () => <Stage open={[FILES_ENTRY, APPS[1]]} then={sized(2, { x: 480, y: 150, w: 760, h: 520 })} />,
  'desk-four-windows': () => <Stage open={[FILES_ENTRY, APPS[1], APPS[0], APPS[3]]} />,
  'desk-one-window': () => <Stage open={[APPS[1]]} then={sized(1, { x: 240, y: 20, w: 700, h: 520 })} />,
  'desk-framed-windows': () => <Stage open={[APPS[4], APPS[4]]} then={[...sized(1, { x: 60, y: 40, w: 600, h: 480 }), ...sized(2, { x: 420, y: 60, w: 620, h: 480 })]} />,
  'desk-tasks': () => <Stage open={[FILES_ENTRY, APPS[1], APPS[0], APPS[3]]} then={[...sized(1, { x: 130, y: 20, w: 500, h: 330 }), ...sized(3, { x: 700, y: 20, w: 470, h: 420 }), ...sized(2, { x: 860, y: 190, w: 380, h: 420 }), ...sized(4, { x: 240, y: 180, w: 620, h: 420 }), { kind: 'task', id: 2, to: 'new' }, { kind: 'task', id: 4, to: 1 }, { kind: 'name-task', task: 1, name: 'Incident 214 review' }, { kind: 'task', id: 3, to: 'new' }, { kind: 'name-task', task: 2, name: 'Quarterly plan' }]} />,
  'desk-files': () => <Stage open={[FILES_ENTRY]} filesAt={withPeer(2n)} />,
  'desk-files-empty': () => <Stage open={[FILES_ENTRY]} filesAt={mine('/Empty')} />,
  'desk-explorer': () => <Stage open={[FILES_ENTRY]} filesAt={mine('/')} then={sized(1, { x: 130, y: 20, w: 1000, h: 620 })} />,
  'desk-explorer-300': () => <Stage open={[APPS[1], APPS[0], FILES_ENTRY]} filesAt={mine('/')} rows={300} then={sized(3, { x: 200, y: 20, w: 900, h: 600 })} />,
  'desk-explorer-5000': () => <Stage open={[APPS[1], APPS[0], FILES_ENTRY]} filesAt={mine('/')} rows={5000} then={sized(3, { x: 200, y: 20, w: 900, h: 600 })} />,
  'desk-files-small': () => <Stage open={[FILES_ENTRY]} filesAt={withPeer(2n)} then={sized(1, { x: 140, y: 40, w: 380, h: 560 })} />,
  'desk-about': () => <WithAgent><MemoryRouter><Stage open={[]} then={[openAbout]} /></MemoryRouter></WithAgent>,
  'desk-network': () => <Stage open={[FILES_ENTRY]} filesAt={{ kind: 'people' }} />,
};
