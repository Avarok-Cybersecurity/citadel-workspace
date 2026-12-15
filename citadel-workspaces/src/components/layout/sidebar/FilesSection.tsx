import { Folder } from "lucide-react";
import { rowClass } from './selected-row';
import { ROW_HEIGHT } from './sidebar-row-layout';
import { SECTION } from './SectionHeading';
import { cn } from '@/lib/utils';
import { mayLeaveEditor } from '@/lib/leave-editor';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { useCallback } from "react";
import type { KnownPeer } from './file-details';
import { RecentFiles } from './RecentFiles';
import { useRecentFiles, type RecentFilesRead } from './use-recent-files';
import { useRegisteredPeers } from '@/hooks';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { RECENT_FILES_SHOWN, type RecentFile } from '@/lib/recent-files/recent-file';
import { fileManagerTargetOf } from '@/lib/recent-files/recent-file-location';
import { pageRecentFiles } from '@/lib/recent-files/page-recent-files';
import { errorLog } from '@/lib/debug-config';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { useNavigate, useLocation } from "react-router-dom";
import { fileManagerHref } from "@/lib/file-manager-location";
import { FILE_MANAGER_SECTION } from '@/lib/workspace-navigation';
import type { NavigateFunction } from 'react-router';

export const FilesSection: () => JSX.Element = (): JSX.Element => {
  const { account, files }: RecentFilesRead = useRecentFiles(pageRecentFiles, getCurrentCid);
  const { registeredPeers } = useRegisteredPeers();
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const navigate: NavigateFunction = useNavigate();
  const location: ReturnType<typeof useLocation> = useLocation();

  const peerFor: (cid: bigint) => KnownPeer | undefined = useCallback((cid: bigint): KnownPeer | undefined => registeredPeers.find(peer => peer.cid === cid.toString()), [registeredPeers]);

  // Its address in the file manager, which opens it in its app; a file that is gone says so there.
  const handleOpen = async (file: RecentFile): Promise<void> => {
    if (!(await mayLeaveEditor(confirm))) return;
    void navigate(fileManagerHref(location.search, fileManagerTargetOf(file)));
  };

  const handleRemove = (file: RecentFile): void => {
    if (account === null) return;
    pageRecentFiles.remove(account, file).catch((error: unknown): void => { errorLog('RecentFiles', `${file.name} could not be removed from the recent files`, error); });
  };

  const isFileManagerActive: boolean = new URLSearchParams(location.search).get('section') === FILE_MANAGER_SECTION;

  const handleFileManagerClick = async (): Promise<void> => {
    // Deletes nodeId from the URL, which unmounts the editor.
    if (!(await mayLeaveEditor(confirm))) return;

    // The server, at the top level: the button names no member, so it opens
    // nobody's storage but your own. It used to open the first registered peer's.
    void navigate(fileManagerHref(location.search, { storage: { kind: 'server' }, path: '/', item: null, via: null }));
  };

  return (
    <>
      {/* Files is the sidebar's last row, under Conversations (owner, 2026-12-14), and the files this account
          opened last hang under it, inside its row, when there are any. No heading and no "nothing yet" row. */}
      <SidebarGroup className={SECTION} data-testid="files-section">
        <SidebarGroupContent>
          <SidebarMenu className="gap-[2px]">
            <SidebarMenuItem>
              <SidebarMenuButton isActive={isFileManagerActive} aria-current={isFileManagerActive ? 'page' : undefined} className={cn(rowClass(isFileManagerActive), ROW_HEIGHT)} onClick={() => void handleFileManagerClick()} data-testid="file-manager-button">
                <Folder className="!size-[18px]" aria-hidden="true" />
                <span>Files</span>
              </SidebarMenuButton>
              <RecentFiles files={files.slice(0, RECENT_FILES_SHOWN)} peerFor={peerFor} onOpen={(file: RecentFile) => void handleOpen(file)} onRemove={handleRemove} />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );
};
