/**
 * The file manager: the top bar and address bar, the open folder (or a screen
 * saying why there is none), the inspector or bulk bar for the selection, the
 * transfers panel and the status strip.
 *
 * Whose storage and which folder come from the address (useFileManagerPlace);
 * this assembles the parts around them.
 */
import { TreeScope } from "@/types/revfs-types";
import { useFileManagerContent, type UseFileManagerContentResult } from "./useFileManagerContent";
import { useFileManagerView, refreshLabel, type FileManagerView } from './useFileManagerView';
import { uploadAvailability } from "./upload-refusal";
import { FileManagerTopBar } from './FileManagerTopBar';
import { FolderBar } from './FolderBar';
import type { TransfersControl } from './TransfersCount';
import { FileManagerBody, shownBy, type FileManagerShown } from './FileManagerBody';
import { FileManagerBrowser } from './FileManagerBrowser';
import { FileManagerModals } from './FileManagerModals';
import { TransfersPanel } from './TransfersPanel';
import { FileManagerStatusStrip } from './FileManagerStatusStrip';
import { connectedCount } from './storage-peers';
import { itemCountLabel } from './address-bar-model';
import { useMemo, type ReactNode } from 'react';
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import { RecentlyOpened } from './recent/RecentlyOpened';
import { SharedLiveDocuments } from './recent/SharedLiveDocuments';
import { foldersRecentStore } from '@/lib/chat/recent/agent-recent-store';
import { appTranscripts } from '@/lib/chat/recent/messenger-transcripts';

export const FileManagerContent: () => JSX.Element = (): JSX.Element => {
  const fm: UseFileManagerContentResult = useFileManagerContent();
  const v: FileManagerView = useFileManagerView(fm);
  const { registeredPeers } = fm;
  const recentStore: RecentStore = useMemo((): RecentStore => foldersRecentStore((): readonly bigint[] => registeredPeers.map((p) => p.cid)), [registeredPeers]);

  const { shown, browsing, folder, opened }: FileManagerShown = shownBy(fm);
  const peerName: string | null = fm.storageMode === TreeScope.Peer && fm.peerRegistered ? fm.storageLabel : null;
  const recent: boolean = fm.place.location.recent;
  // What two peers have in common opens on their storage's top folder: its files, and the live
  // documents shared in their chat.
  const sharedWith: bigint | null = !recent && folder !== null && fm.currentPath === '/' && fm.storage.kind === 'peer' && fm.peerRegistered ? fm.storage.cid : null;

  // Under the list, beside the inspector; under everything when there is no list.
  const footer: ReactNode = (
    <>
      {v.transfersOpen && (
        <TransfersPanel rows={v.transfers.rows} active={v.transfers.active} pendingPaths={fm.pendingPaths}
          peerLabel={fm.storageLabel} onClose={() => v.setTransfersOpen(false)} />
      )}
      {browsing && (
        <FileManagerStatusStrip
          connectedPeers={connectedCount(fm.registeredPeers)} storageName={fm.storageName}
          usedBytes={fm.storageUsed} quotaBytes={fm.storageQuota} hostingFor={peerName}
        />
      )}
    </>
  );

  const transfers: TransfersControl = { active: v.transfers.active, open: v.transfersOpen, onToggle: () => v.setTransfersOpen(!v.transfersOpen) };

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <FileManagerTopBar
        documentOpen={opened !== null}
        storage={fm.storage} peers={fm.registeredPeers} peersLoading={fm.peersLoading} peerName={peerName}
        onOpenStorage={fm.place.openStorage} recent={recent} onOpenRecent={fm.place.openRecent}
        folder={folder === null || recent ? null : {
          filterText: fm.filterText, onFilterChange: fm.setFilterText,
          onNewFolder: () => v.actions.newFolder(fm.currentPath), onUpload: () => v.actions.upload(fm.currentPath),
          upload: uploadAvailability(fm.currentPath, fm.storageOffer),
        }}
        transfers={transfers}
      />
      {browsing && !recent && opened === null && (
        <FolderBar
          tree={fm.tree} path={fm.currentPath} storageName={fm.storageLabel} onOpenFolder={fm.place.openFolder} back={fm.place.back} up={fm.place.up}
          countLabel={folder ? itemCountLabel(folder.children ?? []) : null}
          sortField={fm.sortField} sortDirection={fm.sortDirection} onSortChange={fm.handleSortChange}
          view={v.view} onViewChange={v.setView} onRefresh={v.actions.refresh} refreshLabel={refreshLabel(fm.storageMode)}
          filter={folder && { text: fm.filterText, onChange: fm.setFilterText }} transfers={transfers}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {sharedWith !== null && <SharedLiveDocuments transcripts={appTranscripts} peerCid={sharedWith} peers={fm.registeredPeers} whenEmpty="say" />}
        {recent ? <RecentlyOpened store={recentStore} account={fm.myCid} peers={fm.registeredPeers} /> : <FileManagerBody fm={fm} v={v} shown={shown} opened={opened}>{fm.tree && <FileManagerBrowser fm={fm} v={v} tree={fm.tree} footer={footer} />}</FileManagerBody>}
      </div>
      {!browsing && footer}
      <FileManagerModals fm={fm} v={v} />
    </div>
  );
};
