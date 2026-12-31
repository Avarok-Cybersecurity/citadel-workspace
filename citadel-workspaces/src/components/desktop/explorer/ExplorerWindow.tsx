/**
 * The explorer over what this person has: the file manager's own storages, actions and dialogs
 * (components/file-manager), the contacts, the files opened lately, and the spaces they may see.
 * Nothing here is a second way to do any of it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { FileManagerBody, shownBy, type FileManagerShown } from '@/components/file-manager/FileManagerBody';
import { FileManagerModals } from '@/components/file-manager/FileManagerModals';
import { formatModified } from '@/components/file-manager/item-format';
import { opensOnActivation } from '@/components/file-manager/item-permissions';
import { MissingItem } from '@/components/file-manager/MissingItem';
import { SharedLiveDocuments } from '@/components/file-manager/recent/SharedLiveDocuments';
import type { StoragePeer } from '@/components/file-manager/storage-peers';
import { TransfersPanel } from '@/components/file-manager/TransfersPanel';
import { uploadAvailability } from '@/components/file-manager/upload-refusal';
import { useFileManagerContent, type UseFileManagerContentResult } from '@/components/file-manager/useFileManagerContent';
import { refreshLabel, useFileManagerView, type FileManagerView } from '@/components/file-manager/useFileManagerView';
import type { VFSItemActions } from '@/components/file-manager/vfs-item-actions';
import { VFSInspector, VFSInspectorSheet, type VFSInspectorProps } from '@/components/file-manager/VFSInspector';
import { appTranscripts } from '@/lib/chat/recent/messenger-transcripts';
import { errorLog } from '@/lib/debug-config';
import { entryOfNode, peopleEntries, recentEntries, spaceEntries, type ExplorerEntry } from '@/lib/explorer/entries';
import { folderPlace, type ExplorerPlace, type OpenStorage } from '@/lib/explorer/place';
import type { PlacePerson, PlaceSources } from '@/lib/explorer/place-tree';
import { pathTo } from '@/lib/desktop/desk-map';
import { findNodeByPath } from '@/lib/revfs/tree-operations';
import { parentPath } from '@/lib/revfs/tree-queries';
import type { RecentFile } from '@/lib/recent-files/recent-file';
import type { RevfsNode } from '@/types/revfs-types';
import { useDeskPorts, type DeskMap, type DeskPorts, type FilesDesk } from '../desk-ports';
import { useRecentFiles } from '../use-desk-recents';
import { Explorer, type OpenFolder } from './Explorer';
import type { SideSection } from './ExplorerSide';
import { sideSections } from './side-sections';
import { pageStorageReader } from './storage-reader';
import type { ExplorerNav } from './use-explorer-nav';
import { useDeskActions } from './use-desk-actions';
import { useStorageTrees, type StorageTrees } from './use-storage-trees';

const MINUTE_MS: number = 60_000;
const reachOf = (peer: StoragePeer): string => (peer.isConnected === true ? 'Connected' : peer.isOnline === true ? 'Online' : 'Not connected');

const EMPTY: Record<ExplorerPlace['kind'], string> = {
  storage: 'This folder is empty.',
  recents: 'Files you open show up here.',
  people: 'You share a folder with nobody yet. Add a contact, and the folder you share with them shows up here.',
  space: 'There are no spaces inside this one. Files sent here are in its chat.',
};

function useNow(ports: DeskPorts): number {
  const { clock } = ports;
  const [now, setNow] = useState<number>((): number => clock.now());
  useEffect((): (() => void) => clock.every(MINUTE_MS, (): void => setNow(clock.now())), [clock]);
  return now;
}

export function ExplorerWindow({ account, spaceId, nav, desk }: { account: bigint | null; spaceId: string; nav: ExplorerNav; desk: FilesDesk }): JSX.Element {
  const fm: UseFileManagerContentResult = useFileManagerContent();
  const v: FileManagerView = useFileManagerView(fm);
  const ports: DeskPorts = useDeskPorts();
  const map: DeskMap = ports.useMap(account ?? undefined);
  const recents: readonly RecentFile[] = useRecentFiles(ports.recentFiles, account);
  const now: number = useNow(ports);
  const { place } = nav;
  const [detailed, setDetailed] = useState<string | null>(null);

  const openStorage: { storage: OpenStorage; tree: RevfsNode } | null = useMemo(() => (fm.tree === null || fm.storage.kind === 'invalid' ? null : { storage: fm.storage, tree: fm.tree }), [fm.tree, fm.storage]);
  const { tree, read }: StorageTrees = useStorageTrees(pageStorageReader, account, openStorage);
  useEffect((): void => {
    if (account !== null) read({ kind: 'server' }).catch((e: unknown): void => errorLog('Desktop', 'the own files could not be read for the favourites', e));
  }, [account, read]);
  const sources: PlaceSources = useMemo((): PlaceSources => ({
    me: account, workspace: pathTo(spaceId, map.node)[0]?.nodeId ?? null, space: map.node, tree,
    people: fm.registeredPeers.filter((p: StoragePeer): boolean => p.cid !== account).map((p: StoragePeer): PlacePerson => ({ cid: p.cid, name: p.displayName })),
  }), [account, spaceId, map.node, tree, fm.registeredPeers]);

  const { clearSelection, setFilterText } = fm;
  const isStorage: boolean = place.kind === 'storage';
  // The file manager does this for its own folders; the lists are not its places.
  useEffect((): void => { setDetailed(null); if (!isStorage) { clearSelection(); setFilterText(''); } }, [place, isStorage, clearSelection, setFilterText]);

  const { shown, folder, opened }: FileManagerShown = shownBy(fm);
  const listed: RevfsNode | null = isStorage ? folder : null;
  const entries: readonly ExplorerEntry[] = useMemo((): readonly ExplorerEntry[] => {
    if (place.kind === 'recents') return recentEntries(recents);
    if (place.kind === 'space') return spaceEntries(place.id, sources);
    if (place.kind === 'people') return peopleEntries(sources, (cid: bigint): string | null => { const p: StoragePeer | undefined = fm.registeredPeers.find((x: StoragePeer): boolean => x.cid === cid); return p === undefined ? null : reachOf(p); });
    return (listed?.children ?? []).map(entryOfNode);
  }, [place, recents, sources, listed, fm.registeredPeers]);

  // Details open where they are asked for, beside the list, instead of with every selection.
  const onDesk: VFSItemActions = useDeskActions(v.actions, desk, fm);
  const actions: VFSItemActions = useMemo((): VFSItemActions => ({ ...onDesk, inspect: (node: RevfsNode): void => setDetailed((was: string | null): string | null => (was === node.path ? null : node.path)) }), [onDesk]);
  const open = (entry: ExplorerEntry): boolean => {
    if (entry.leads !== null) nav.go(entry.leads);
    else if (entry.node?.type === 'directory') actions.openFolder(entry.node.path);
    else if (entry.node !== null && opensOnActivation(entry.node)) actions.openFile(entry.node);
    else return false;
    return true;
  };

  const openFolder: OpenFolder | null = listed === null || fm.tree === null ? null : {
    tree: fm.tree, onMove: (nodes: RevfsNode[], to: string): void => { void fm.handleMove(nodes, to); },
    work: { path: fm.currentPath, actions, hasPasteItems: fm.hasPasteItems, cut: fm.cutItemPaths, pending: fm.pendingPaths, waitsFor: fm.storageLabel },
    tools: { upload: uploadAvailability(fm.currentPath, fm.storageOffer), onUpload: (): void => actions.upload(fm.currentPath), onNewFolder: (): void => actions.newFolder(fm.currentPath), onRefresh: actions.refresh, refreshLabel: refreshLabel(fm.storageMode) },
  };
  const detail: RevfsNode | null = detailed === null || fm.tree === null || listed === null ? null : findNodeByPath(fm.tree, detailed);
  const beside = (narrow: boolean): ReactNode => {
    if (detail === null) return null;
    const about: VFSInspectorProps = {
      node: detail, actions, peerName: fm.storage.kind === 'peer' ? fm.storageLabel : null, storageName: fm.storageName, from: detail.fileMetadata ? v.nameOf(detail.fileMetadata.uploadedByCid) : null,
      modified: formatModified(detail.updatedAt, now, undefined), onClose: (): void => setDetailed(null),
    };
    return narrow ? <VFSInspectorSheet {...about} /> : <VFSInspector {...about} />;
  };
  const atTop: boolean = listed !== null && fm.currentPath === '/' && fm.storage.kind === 'peer' && fm.peerRegistered;
  const instead: { shows: ReactNode; file: string | null } | null = !isStorage || listed !== null ? null : shown === 'browser' && opened === null ? null
    : { shows: <div className="flex min-h-0 min-w-0 flex-1 flex-col"><FileManagerBody fm={fm} v={v} shown={shown} opened={opened}>{null}</FileManagerBody></div>, file: opened?.name ?? null };
  const at: ExplorerPlace = opened !== null && place.kind === 'storage' ? folderPlace(place.target.storage, parentPath(opened.path)) : place;
  const sections: readonly SideSection[] = useMemo((): SideSection[] => sideSections(sources, spaceId), [sources, spaceId]);
  return (
    <>
      <Explorer
        nav={nav} at={at} sources={sources} read={read} sections={sections}
        entries={entries} empty={isStorage && listed === null ? 'This folder is not here any more. It may have been renamed, moved or deleted.' : EMPTY[place.kind]} dateName={place.kind === 'recents' ? 'Date opened' : 'Date modified'}
        folder={openFolder} selected={fm.selectedPaths} onSelected={fm.selectPaths} open={open} search={{ text: fm.filterText, onText: fm.setFilterText }}
        onOpenSpace={place.kind === 'space' && place.id !== spaceId ? (): void => map.goTo(place.id) : null}
        transfers={v.transfers.rows.length === 0 ? null : { active: v.transfers.active, open: v.transfersOpen, onToggle: (): void => v.setTransfersOpen(!v.transfersOpen) }}
        now={now} instead={instead} beside={beside}
        above={isStorage && <><MissingItem name={listed === null ? null : fm.missingItem} />{atTop && fm.storage.kind === 'peer' && <SharedLiveDocuments transcripts={appTranscripts} peerCid={fm.storage.cid} peers={fm.registeredPeers} whenEmpty="nothing" />}</>}
        below={v.transfersOpen && <TransfersPanel rows={v.transfers.rows} active={v.transfers.active} pendingPaths={fm.pendingPaths} peerLabel={fm.storageLabel} onClose={(): void => v.setTransfersOpen(false)} />}
      />
      <FileManagerModals fm={fm} v={v} />
    </>
  );
}
