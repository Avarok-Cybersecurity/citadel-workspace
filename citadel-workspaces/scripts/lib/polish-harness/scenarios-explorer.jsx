/**
 * The file explorer of a desktop's window, over a storage held in the page: the real places, tools,
 * list, path and place tree, and the real rules for what may be moved and renamed. What is typed
 * in is what the app would supply: the files, the people a folder is shared with, and the spaces.
 * Moving, renaming and making a folder really change the tree, so a check sees what a person would.
 */
import { useCallback, useMemo, useState } from 'react';
import { Explorer } from '@/components/desktop/explorer/Explorer';
import { sideSections } from '@/components/desktop/explorer/side-sections';
import { useExplorerNav } from '@/components/desktop/explorer/use-explorer-nav';
import { opensOnActivation } from '@/components/file-manager/item-permissions';
import { entryOfNode, peopleEntries, recentEntries, spaceEntries } from '@/lib/explorer/entries';
import { baseName, findNodeByPath, moveNode, renameNode } from '@/lib/revfs/tree-operations';
import { RevfsFileState } from '@/types/revfs-types';
import { NO_ACTIONS } from './scenarios-file-manager.jsx';

const ADA_CID = 2n;
export const PEOPLE = [{ cid: ADA_CID, name: 'Ada Lovelace', reach: 'Connected' }, { cid: 12n, name: 'Pedro Ramos', reach: 'Online' }, { cid: 13n, name: 'Tove Virtanen-Lindqvist af Hällström', reach: 'Not connected' }];

const DAY = 86_400_000;
/** @param {number} days @param {number} h @param {number} m */
const at = (days, h, m) => new Date(new Date(Date.now() - days * DAY).setHours(h, m, 0, 0)).getTime();
/** @param {string} path @param {number} size @param {number} when @param {RevfsFileState} [state] @returns {import('@/types/revfs-types').RevfsNode} */
const file = (path, size, when, state = RevfsFileState.ServerStored) => { const name = baseName(path); return { name, type: 'file', path, createdAt: when, updatedAt: when, fileState: state, fileMetadata: { fileId: name, fileName: name, fileSize: size, fileType: '', virtualDirectory: '/', uploadedByCid: 7n } }; };
/** @param {string} path @param {number} when @param {import('@/types/revfs-types').RevfsNode[]} children @returns {import('@/types/revfs-types').RevfsNode} */
const dir = (path, when, children) => ({ name: baseName(path) || '/', type: 'directory', path, createdAt: when, updatedAt: when, children });

/** @param {number} rows how many more files the top folder holds */
const mine = (rows) => dir('/', at(0, 8, 0), [
  dir('/Documents', at(1, 9, 30), []), dir('/Received Files', at(3, 8, 5), []), dir('/Sent Files', at(3, 8, 5), []),
  dir('/Incident 214', at(0, 13, 12), [dir('/Incident 214/Photos', at(0, 11, 0), []), file('/Incident 214/timeline.xlsx', 48_000, at(0, 12, 40))]),
  dir('/Empty', at(40, 8, 0), []),
  file('/shift-handover.txt', 2_100, at(0, 13, 37)), file('/pump-house-photo.jpg', 3_400_000, at(0, 11, 2)),
  file('/analytical-engine-notes-final-v3-with-the-long-appendix.pdf', 2_400_000, at(1, 16, 20)), file('/budget.xlsx', 48_000, at(2, 9, 41)),
  file('/launch-slides.pptx', 12_600_000, at(5, 10, 0)), file('/<b>not markup<b>.md', 900, at(60, 9, 0)), file('/README', 1_200, at(90, 9, 0)),
  ...Array.from({ length: rows }, (_, i) => file(`/measurement-${String(i).padStart(4, '0')}.csv`, 1_000 + i * 37, at(i % 45, 9, i % 60))),
]);
const adas = () => dir('/', at(0, 8, 0), [dir('/Received Files', at(3, 8, 5), []), dir('/Sent Files', at(3, 8, 5), []), dir('/Bridge revisions', at(1, 9, 0), [file('/Bridge revisions/span-detail-rev-c.dwg', 8_400_000, at(1, 9, 0), RevfsFileState.Remote)]), file('/girders.pdf', 640_000, at(0, 9, 5), RevfsFileState.Remote), file('/loads.xlsx', 71_000, at(6, 9, 5), RevfsFileState.Remote), file('/hosted-for-ada.zip', 9_000_000, at(8, 9, 5), RevfsFileState.Hosted)]);
/** @type {import('@/lib/recent-files/recent-file').RecentFile[]} */
const RECENTS = [{ target: { kind: 'server' }, path: '/shift-handover.txt', name: 'shift-handover.txt', peerName: null, app: 'docs', openedAt: at(0, 13, 40) }, { target: { kind: 'peer', cid: ADA_CID }, path: '/girders.pdf', name: 'girders.pdf', peerName: 'Ada Lovelace', app: 'docs', openedAt: at(1, 9, 5) }];
const EMPTY = { storage: 'This folder is empty.', recents: 'Files you open show up here.', people: 'You share a folder with nobody yet.', space: 'There are no spaces inside this one. Files sent here are in its chat.' };
const NONE = new Set();

/**
 * @param {{ start: import('@/lib/explorer/place').ExplorerPlace, rows?: number, space: (id: string) => import('@/lib/desktop/desk-map').MapNode | null }} props
 */
export function HarnessExplorer({ start, rows = 0, space }) {
  const nav = useExplorerNav(start, 7n, useCallback(() => {}, []));
  const [own, setOwn] = useState(() => mine(rows));
  const [adaTree, setAda] = useState(/** @type {import('@/types/revfs-types').RevfsNode | null} */ (null));
  const [selected, setSelected] = useState(/** @type {ReadonlySet<string>} */ (NONE));
  const [text, setText] = useState('');
  const [did, setDid] = useState(/** @type {string[]} */ ([]));
  const say = (/** @type {string} */ what) => setDid((all) => [...all, what]);
  const { place } = nav;
  const peer = place.kind === 'storage' && place.target.storage.kind === 'peer';
  const sources = useMemo(() => ({
    me: 7n, people: PEOPLE, workspace: 'hw', space,
    tree: (/** @type {import('@/lib/explorer/place').OpenStorage} */ s) => (s.kind === 'server' ? own : s.cid === ADA_CID ? adaTree ?? (peer ? adas() : null) : null),
  }), [own, adaTree, peer, space]);
  const read = useCallback(async (/** @type {import('@/lib/explorer/place').OpenStorage} */ s) => { if (s.kind === 'peer' && s.cid !== ADA_CID) throw new Error('that person is not connected'); setAda((was) => was ?? adas()); }, []);
  const tree = place.kind === 'storage' ? sources.tree(place.target.storage) : null;
  const path = place.kind === 'storage' ? place.target.path : '/';
  const listed = tree === null ? null : findNodeByPath(tree, path);
  const entries = useMemo(() => (place.kind === 'recents' ? recentEntries(RECENTS) : place.kind === 'people' ? peopleEntries(sources, (cid) => PEOPLE.find((p) => p.cid === cid)?.reach ?? null) : place.kind === 'space' ? spaceEntries(place.id, sources) : (listed?.children ?? []).map(entryOfNode)), [place, sources, listed]);
  const keep = peer ? setAda : setOwn;
  const go = (/** @type {string} */ to) => { if (place.kind === 'storage') nav.go({ kind: 'storage', target: { ...place.target, path: to, item: null } }); };
  const actions = { ...NO_ACTIONS, openFolder: go, openFile: (/** @type {{ path: string }} */ n) => say(`open ${n.path}`), inspect: (/** @type {{ path: string }} */ n) => say(`details ${n.path}`), share: (/** @type {{ path: string }[]} */ n) => say(`send ${n.map((x) => x.path).join(' ')}`), remove: (/** @type {{ path: string }[]} */ n) => say(`remove ${n.map((x) => x.path).join(' ')}`), rename: async (/** @type {string} */ from, /** @type {string} */ to) => { if (tree !== null) keep(renameNode(tree, from, to)[0]); } };
  const open = (/** @type {import('@/lib/explorer/entries').ExplorerEntry} */ e) => {
    if (e.leads !== null) nav.go(e.leads); else if (e.node?.type === 'directory') go(e.node.path); else if (e.node !== null && opensOnActivation(e.node)) actions.openFile(e.node); else return false;
    return true;
  };
  return (
    <>
      <Explorer
        nav={nav} at={place} sources={sources} read={read} sections={sideSections(sources, 'room')} entries={entries} empty={EMPTY[place.kind]} dateName={place.kind === 'recents' ? 'Date opened' : 'Date modified'}
        folder={tree === null ? null : {
          tree, onMove: (nodes, to) => { keep(nodes.reduce((t, n) => moveNode(t, n.path, to)[0], tree)); say(`move ${nodes.map((n) => n.path).join(' ')} to ${to}`); },
          work: { path, actions, hasPasteItems: false, cut: NONE, pending: NONE, waitsFor: 'Ada Lovelace' },
          tools: { upload: { kind: 'offered' }, onUpload: () => say('upload'), onNewFolder: () => say('new folder'), onRefresh: () => say('refresh'), refreshLabel: 'Refresh' },
        }}
        selected={selected} onSelected={(keys) => setSelected(new Set(keys))} open={open} search={{ text, onText: setText }} onOpenSpace={place.kind === 'space' ? () => say(`go ${place.id}`) : null}
        transfers={null} now={Date.now()} instead={null} above={null} beside={() => null} below={null}
      />
      <output hidden data-testid="explorer-did">{did.join('\n')}</output>
      <output hidden data-testid="explorer-selected">{[...selected].join('\n')}</output>
    </>
  );
}
