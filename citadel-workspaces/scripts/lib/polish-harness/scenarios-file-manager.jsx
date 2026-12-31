/**
 * The file manager, assembled from its real parts with typed-in input: the top bar, the address bar, the
 * browser (list or grid, inspector or bulk bar) and the footer, in the states the redesign has to hold --
 * list, grid, one item inspected, several selected, transfers open, an empty folder, a deep path.
 * The services behind FileManagerContent are not here; nothing here replaces a component.
 */
import { useState } from 'react';
import { openersOfNode } from '@/components/file-manager/file-openers';
import { BUILT_IN_OPENERS } from '@/lib/citadel-apps/openers/built-in-openers';
import { FileManagerTopBar } from '@/components/file-manager/FileManagerTopBar';
import { FolderBar } from '@/components/file-manager/FolderBar';
import { FileManagerBrowser } from '@/components/file-manager/FileManagerBrowser';
import { TransfersPanel } from '@/components/file-manager/TransfersPanel';
import { FileManagerStatusStrip } from '@/components/file-manager/FileManagerStatusStrip';
import { selectionPanel } from '@/components/file-manager/selection-panel';
import { itemCountLabel } from '@/components/file-manager/address-bar-model';
import { findNodeByPath } from '@/lib/revfs/tree-operations';
import { TreeScope } from '@/types/revfs-types';
import { Shell } from './scenarios-screens.jsx';

const NOTHING = () => {};

/** Every action a view can take, doing nothing: the harness measures layout, not behaviour. */
export const NO_ACTIONS = {
  openFolder: NOTHING, openFile: NOTHING, inspect: NOTHING, download: NOTHING, share: NOTHING, moveTo: NOTHING,
  copyLink: NOTHING, remove: NOTHING, rename: async () => {}, cut: NOTHING, copy: NOTHING, paste: async () => {},
  newFolder: NOTHING, upload: NOTHING, refresh: NOTHING, drop: NOTHING,
  openersOf: (node) => openersOfNode(node, BUILT_IN_OPENERS, null), openIn: NOTHING, asWidget: () => null,
};

const ME = 1n;
const ADA_CID = 2n;
export const ADA = { cid: ADA_CID, username: 'ada', displayName: 'Ada Lovelace', isOnline: true, isConnected: true, connectionPath: null };
export const GRACE = { cid: 3n, username: 'grace', displayName: 'Grace Hopper', isOnline: true, isConnected: false, connectionPath: null };
const today = (h, m) => new Date().setHours(h, m, 0, 0);

const file = (dir, name, size, type, by, at, state) => ({
  name, type: 'file', path: `${dir === '/' ? '' : dir}/${name}`, createdAt: at, updatedAt: at, fileState: state,
  fileMetadata: { fileId: name, fileName: name, fileSize: size, fileType: type, virtualDirectory: dir, uploadedByCid: by },
});
const folder = (path, children, at) => ({ name: path.split('/').pop(), type: 'directory', path, createdAt: at, updatedAt: at, children });

const DEEP = '/Designs/Archive/2026 drawings/Bridge revisions';
const TREE = folder('/', [
  folder('/Sent Files', [], today(8, 0)),
  folder('/Received Files', [], today(8, 0)),
  folder('/Designs', [folder('/Designs/Archive', [folder('/Designs/Archive/2026 drawings', [folder(DEEP, [
    file(DEEP, 'span-detail-rev-c.dwg', 8_400_000, 'application/acad', ADA_CID, today(9, 12), 'Remote'),
  ], today(9, 0))], today(9, 0))], today(9, 0))], today(8, 30)),
  folder('/Empty', [], today(8, 0)),
  file('/', 'analytical-engine-notes-final-v3-with-the-long-appendix.pdf', 2_400_000, 'application/pdf', ADA_CID, today(10, 4), 'Remote'),
  file('/', 'budget.xlsx', 48_000, 'application/vnd.ms-excel', ME, today(9, 41), 'Remote'),
  file('/', 'launch-slides.pptx', 12_600_000, 'application/vnd.ms-powerpoint', ADA_CID, 1_760_000_000_000, 'Hosted'),
  file('/', 'README', 1_200, 'text/plain', ME, 1_750_000_000_000, 'Remote'),
]);

const TRANSFERS = [
  { id: 't1', name: 'span-detail-rev-c.dwg', status: 'active', percent: 62, figure: '62% · 1.4 MB/s', line: 'From Ada Lovelace · about 4 s left' },
  { id: 't2', name: 'budget.xlsx', status: 'done', percent: 100, figure: 'Done', line: 'Received 09:41 · verified' },
  { id: 't3', name: 'launch-slides.pptx', status: 'failed', percent: 18, figure: 'Failed', line: 'To Ada Lovelace · the connection dropped' },
];

/**
 * The screen the redesign draws, from the parts FileManagerContent assembles, in a given state.
 * `recent` replaces the address bar and folder (Recently opened); `above` sits over the folder.
 * @param {{ path?: string, view?: 'list' | 'grid', selected?: string[], transfers?: boolean, filter?: string,
 *   storage?: { kind: 'server' } | { kind: 'peer', cid: bigint }, recent?: import('react').ReactNode | null,
 *   height?: string, onSelect?: (path: string) => void, onOpen?: (path: string) => void,
 *   above?: import('react').ReactNode, state?: import('@/contexts/WorkspaceContext').WorkspaceState }} props
 */
export function Screen({ path = '/', view = 'list', selected = [], transfers = false, filter = '', storage = { kind: 'peer', cid: ADA_CID }, recent = null, above = null, state = undefined, onSelect = NOTHING, onOpen = NOTHING, height = '100dvh' }) {
  const isPeer = storage.kind === 'peer';
  const storageLabel = isPeer ? ADA.displayName : 'Server';
  const storageName = isPeer ? `Shared with ${ADA.displayName}` : 'Server storage';
  const selectedPaths = new Set(selected);
  const open = findNodeByPath(TREE, path);
  const fm = {
    storageMode: isPeer ? TreeScope.Peer : TreeScope.Server, storageLabel, storageName, currentPath: path, missingItem: null,
    pendingPaths: new Set(isPeer ? ['/README'] : []), cutItemPaths: new Set(), hasPasteItems: false, selectedPaths,
    selectItem: onSelect, handleSelectAll: NOTHING, clearSelection: NOTHING, sortField: 'name', sortDirection: 'asc',
    filterText: filter, setFilterText: NOTHING, storageOffer: { kind: 'offered' },
  };
  const v = {
    view, actions: { ...NO_ACTIONS, openFolder: onOpen }, panel: selectionPanel(TREE, selectedPaths),
    nameOf: (cid) => (cid === ME ? 'You' : ADA.displayName),
  };
  const footer = (
    <>
      {transfers && <TransfersPanel rows={TRANSFERS} active={1} pendingPaths={fm.pendingPaths} peerLabel={storageLabel} onClose={NOTHING} />}
      <FileManagerStatusStrip connectedPeers={1} storageName={storageName} usedBytes={23_400_000} quotaBytes={1_073_741_824} hostingFor={isPeer ? storageLabel : null} />
    </>
  );
  return (
    <Shell state={state}>
      <div style={{ height, width: '100%' }} className="flex min-w-0 flex-col bg-background" data-testid="fm-screen">
        <FileManagerTopBar
          documentOpen={false}
          storage={storage} peers={[ADA, GRACE]} peersLoading={false} peerName={isPeer ? storageLabel : null} onOpenStorage={NOTHING}
          recent={recent !== null} onOpenRecent={NOTHING}
          folder={recent !== null ? null : { filterText: filter, onFilterChange: NOTHING, onNewFolder: NOTHING, onUpload: NOTHING, upload: { kind: 'offered' } }}
          transfers={{ active: 1, open: transfers, onToggle: NOTHING }}
        />
        {recent}
        {recent === null && <FolderBar
          tree={TREE} path={path} storageName={storageLabel} filter={{ text: filter, onChange: NOTHING }} transfers={{ active: 1, open: transfers, onToggle: NOTHING }} onOpenFolder={NOTHING} back={path === '/' ? null : NOTHING} up={path === '/' ? null : NOTHING}
          countLabel={open ? itemCountLabel(open.children ?? []) : null} sortField="name" sortDirection="asc" onSortChange={NOTHING}
          view={view} onViewChange={NOTHING} onRefresh={NOTHING} refreshLabel={isPeer ? 'Sync with peer' : 'Refresh'}
        />}
        {recent === null && <div className="flex min-h-0 flex-1 flex-col">{above}<FileManagerBrowser fm={fm} v={v} tree={TREE} footer={footer} /></div>}
      </div>
    </Shell>
  );
}

/** Selecting works, so the inspector arrives on the first click; what was opened is on the page. */
function Clickable({ view }) {
  const [selected, setSelected] = useState(/** @type {string[]} */ ([]));
  const [opened, setOpened] = useState(/** @type {string[]} */ ([]));
  return <><Screen view={view} selected={selected} onSelect={(path) => setSelected([path])} onOpen={(path) => setOpened((all) => [...all, path])} /><output hidden data-testid="opened">{opened.join(',')}</output></>;
}

const PDF = '/analytical-engine-notes-final-v3-with-the-long-appendix.pdf';

export const FILE_MANAGER_SCENARIOS = {
  'file-manager': () => <Screen />,
  'file-manager-grid': () => <Screen view="grid" />,
  'file-manager-clicks': () => <Clickable view="list" />,
  'file-manager-clicks-grid': () => <Clickable view="grid" />,
  'file-manager-inspector': () => <Screen selected={[PDF]} />,
  'file-manager-bulk': () => <Screen selected={[PDF, '/budget.xlsx', '/Designs']} />,
  'file-manager-transfers': () => <Screen transfers />,
  'file-manager-empty': () => <Screen path="/Empty" storage={{ kind: 'server' }} />,
  'file-manager-no-matches': () => <Screen filter="quarterly" />,
  'file-manager-deep': () => <Screen path={DEEP} />,
};
