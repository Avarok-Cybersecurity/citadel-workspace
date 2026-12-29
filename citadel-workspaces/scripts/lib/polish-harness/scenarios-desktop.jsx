/**
 * A space's desktop, from md up and on a phone: the launcher, windows, the file browser.
 * The real surface, frames, taskbar, menu, launcher and file places, over the real window manager
 * (lib/desktop), and the file manager's real list (scenarios-file-manager.jsx) in the Files
 * window; what a scenario supplies is what the app would: the apps that reach the space, what
 * was opened lately, the people a folder is shared with, and what an app's window shows.
 */
import { useCallback, useState } from 'react';
import { DESK_LOOK } from '@/components/desktop/looks';
import { DeskPortsProvider } from '@/components/desktop/desk-ports';
import { PAGE_DESK_PORTS } from '@/components/desktop/desk-ports-page';
import { Launcher } from '@/components/desktop/Launcher';
import { FilesSidebar } from '@/components/desktop/FilesSidebar';
import { NetworkPlaces } from '@/components/desktop/NetworkPlaces';
import { entryKey, FILES_ENTRY, LAUNCHER_ENTRY } from '@/components/desktop/desk-entries';
import { deskReducer } from '@/lib/desktop/window-reducer';
import { EMPTY_DESK } from '@/lib/desktop/window-types';
import { DeskMarkOf } from '@/components/desktop/DeskMark';
import { useIsMobile } from '@/hooks/use-mobile';
import { Screen } from './scenarios-file-manager.jsx';

/** @param {string} appId @param {string} name @returns {import('@/components/desktop/desk-entries').DeskEntry} */
const app = (appId, name) => ({ app: { kind: 'app', appId }, name, icon: null });
const APPS = [app('net.avarok.calendar', 'Calendar'), app('com.acme.kanban', 'Kanban'), app('work.synchronized', 'synchronized.work'), app('com.acme.incident-board', 'Incident board'), app('io.example.whiteboard', 'Whiteboard'), app('org.example.retro', 'Supercalifragilistic retrospectives')];
const ENTRIES = [FILES_ENTRY, LAUNCHER_ENTRY, ...APPS];
const PEERS = [
  { cid: 2n, username: 'ada', displayName: 'Ada Lovelace', isOnline: true, isConnected: true, connectionPath: null },
  { cid: 12n, username: 'pedro', displayName: 'Pedro Ramos', isOnline: true, isConnected: false, connectionPath: null },
  { cid: 13n, username: 'tove', displayName: 'Tove Virtanen-Lindqvist af Hällström', isOnline: false, isConnected: false, connectionPath: null },
];
/** @type {FilesHere} */
const MINE = { kind: 'mine' };
/** @type {DeskAction[]} */
const NOTHING_MORE = [];
const MARK = <DeskMarkOf logo={{ type: 'initials', data: 'AC' }} />;

/** The Files window: the real places, the real network page, and the file manager's real list. */
function Files({ start, path }) {
  const [here, setHere] = useState(start);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col md:flex-row" data-testid="desk-files">
      {/* The file manager's scenario stands in a page-high wrapper of its own (the sidebar provider's); in a window it has the window's height, as the real one has. */}
      <style>{'[data-testid="desk-files"] .group\\/sidebar-wrapper { min-height: 0; height: 100%; }'}</style>
      <FilesSidebar here={here} peers={PEERS} onGo={setHere} />
      {here.kind === 'network'
        ? <NetworkPlaces peers={PEERS} loading={false} onOpen={(cid) => setHere({ kind: 'peer', cid })} />
        : <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"><Screen height="100%" path={path} storage={here.kind === 'peer' ? { kind: 'peer', cid: 2n } : { kind: 'server' }} /></div>}
    </div>
  );
}

const Board = ({ name }) => (
  <div className="grid h-full grid-cols-3 gap-[10px] bg-muted/40 p-[12px] text-[13px]" data-testid="desk-board">
    {['To do', 'Doing', 'Done'].map((column) => <div key={column} className="rounded-lg bg-card p-[10px]"><p className="mb-[8px] font-semibold">{column}</p><p className="rounded-md border border-border p-[8px]">{name}</p></div>)}
  </div>
);

/** @typedef {import('@/components/desktop/desk-entries').DeskEntry} DeskEntry */
/** @typedef {import('@/components/desktop/desk-entries').RecentTile} RecentTile */
/** @typedef {import('@/lib/desktop/window-types').DeskAction} DeskAction */
/** @typedef {import('@/components/desktop/FilesSidebar').FilesHere} FilesHere */

/**
 * @param {{ open: DeskEntry[], filesAt?: FilesHere, path?: string, then?: DeskAction[], mayAddTabs?: boolean, height?: string, onStore?: () => void }} props
 */
export function Stage({ open, filesAt = MINE, path = '/', then = NOTHING_MORE, mayAddTabs = true, height = '100dvh', onStore = () => undefined }) {
  const phone = useIsMobile();
  const [area, setArea] = useState(/** @type {import('@/lib/desktop/window-types').Area | null} */ (null));
  const [state, setState] = useState(EMPTY_DESK);
  const [seeded, setSeeded] = useState(false);
  const dispatch = useCallback((/** @type {DeskAction} */ action) => setState((s) => deskReducer(s, action, area ?? { w: 390, h: 700 })), [area]);
  if (area !== null && !seeded) { setSeeded(true); open.forEach((entry) => dispatch({ kind: 'open', app: entry.app, reuse: false })); then.forEach(dispatch); }
  const entryOf = (/** @type {import('@/lib/desktop/window-types').DeskWindow} */ win) => ENTRIES.find((e) => entryKey(e) === entryKey({ app: win.app, name: '', icon: null })) ?? LAUNCHER_ENTRY;
  const onOpen = (/** @type {DeskEntry} */ entry) => dispatch({ kind: 'open', app: entry.app, reuse: true });
  const tile = (/** @type {DeskEntry} */ entry) => /** @type {RecentTile} */ ({ key: entry.name, name: entry.name, about: null, icon: { kind: 'entry', entry }, open: () => onOpen(entry) });
  const doc = (/** @type {string} */ name, /** @type {string} */ about) => /** @type {RecentTile} */ ({ key: `file:${name}`, name, about, icon: { kind: 'file', fileName: name }, open: () => onOpen(FILES_ENTRY) });
  const recents = [doc('Quarterly plan.cdoc', 'your files'), tile(APPS[1]), doc('analytical-engine-notes-final-v3.pdf', 'shared with Ada Lovelace'), tile(FILES_ENTRY), tile(APPS[0])];
  const launcher = { recents, apps: [FILES_ENTRY, ...APPS], appsKnown: true, onOpen, onStore, addTabFor: (/** @type {DeskEntry} */ entry) => (mayAddTabs && entry.app.kind === 'app' && entry.name !== 'Calendar' ? () => undefined : null) };
  const content = (/** @type {import('@/lib/desktop/window-types').DeskWindow} */ win) => (win.app.kind === 'launcher' ? <Launcher {...launcher} /> : win.app.kind === 'files' ? <Files start={filesAt} path={path} /> : <Board name={entryOf(win).name} />);
  const Shell = phone ? DESK_LOOK.Narrow : DESK_LOOK.Wide;
  return (
    <div className="bg-background" style={{ height, width: '100%' }}>
      <DeskPortsProvider value={PAGE_DESK_PORTS}>
        <Shell state={state} area={area} onArea={setArea} dispatch={dispatch} entryOf={entryOf} entries={ENTRIES} recents={recents} onOpen={onOpen} launcher={launcher} personName="Maya Lindqvist" mark={MARK} clock="13:42" content={content}
          onPlace={(place) => { if (place === 'all-apps') onOpen(LAUNCHER_ENTRY); if (place === 'files' || place === 'network') onOpen(FILES_ENTRY); }} />
      </DeskPortsProvider>
      <output hidden data-testid="desk-state">{JSON.stringify(state)}</output>
    </div>
  );
}

export const DESK_LAUNCHER = LAUNCHER_ENTRY;
/** @param {import('@/lib/desktop/window-types').Rect} rect @param {number} id @returns {DeskAction[]} */
const sized = (id, rect) => [{ kind: 'resize', id, rect }];
/** @param {bigint} cid @returns {FilesHere} */
const withPeer = (cid) => ({ kind: 'peer', cid });

export const DESKTOP_SCENARIOS = {
  'desk-launcher': () => <Stage open={[LAUNCHER_ENTRY]} />,
  'desk-launcher-member': () => <Stage open={[LAUNCHER_ENTRY]} mayAddTabs={false} />,
  'desk-two-windows': () => <Stage open={[FILES_ENTRY, APPS[1]]} then={sized(2, { x: 480, y: 150, w: 760, h: 520 })} />,
  'desk-four-windows': () => <Stage open={[FILES_ENTRY, APPS[1], APPS[0], APPS[3]]} />,
  'desk-files': () => <Stage open={[FILES_ENTRY]} filesAt={withPeer(2n)} />,
  'desk-files-empty': () => <Stage open={[FILES_ENTRY]} path="/Empty" />,
  'desk-files-small': () => <Stage open={[FILES_ENTRY]} filesAt={withPeer(2n)} then={sized(1, { x: 140, y: 40, w: 360, h: 560 })} />,
  'desk-network': () => <Stage open={[FILES_ENTRY]} filesAt={{ kind: 'network' }} />,
};
