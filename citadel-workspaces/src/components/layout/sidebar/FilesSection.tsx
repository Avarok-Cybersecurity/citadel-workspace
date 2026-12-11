import { Folder, Home } from "lucide-react";
import { rowClass } from './selected-row';
import { ROW_HEIGHT } from './sidebar-row-layout';
import { cn } from '@/lib/utils';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { FileTypeIcon } from "@/lib/file-icons/file-icon";
import { mayLeaveEditor } from '@/lib/leave-editor';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { formatBytes } from '@/lib/format-bytes';
import { useRegisteredPeers } from '@/hooks';
import { useState, useEffect, useCallback, useRef } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { FilePreviewDialog } from "./FilePreviewDialog";
import { useBrowserSavedFileIO, type SavedFileIO } from '@/lib/received-files/saved-file-io';
import { useNavigate, useLocation } from "react-router-dom";
import { fileManagerHref } from "@/lib/file-manager-location";
import { fileTransferService, FILE_TRANSFER_EVENTS, type FileTransfer } from "@/lib/file-transfer";
import { useEventListeners } from "@/hooks";
import { transferDetails, revfsDownloadDetails, newestFirst, type FileDetails } from './file-details';
import { revfsDownloadHistory, REVFS_DOWNLOAD_EVENTS, type RevfsDownloadRecord } from '@/lib/revfs/download-history';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { debugLog } from '@/lib/debug-config';
import type { NavigateFunction } from 'react-router';

export const FilesSection: () => JSX.Element = (): JSX.Element => {
  const [files, setFiles] = useState<FileDetails[]>([]);
  const [selectedFile, setSelectedFile] = useState<FileDetails | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const { registeredPeers } = useRegisteredPeers();
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const navigate: NavigateFunction = useNavigate();
  const location: ReturnType<typeof useLocation> = useLocation();
  const savedFileIO: SavedFileIO = useBrowserSavedFileIO();

  /**
   * What reached this agent: completed incoming transfers, and files this
   * account pulled back out of RE-VFS storage. The second source was missing,
   * so a pull that landed on disk left this list saying "No downloaded files
   * yet".
   *
   * `latest` drops an answer overtaken by a newer load, so a slow history read
   * cannot write a stale list over a fresh one.
   */
  const latest: React.MutableRefObject<number> = useRef<number>(0);
  const loadFiles: () => Promise<void> = useCallback(async (): Promise<void> => {
    const ticket: number = ++latest.current;
    const usernameForCid = (cid: string): string | undefined =>
      registeredPeers.find(peer => peer.cid.toString() === cid)?.username;
    const transfers: FileTransfer[] = fileTransferService.getAllTransfers()
      .filter(t => t.state === 'complete' && t.isIncoming);

    let pulls: RevfsDownloadRecord[] = [];
    let owner: bigint | null = null;
    try {
      owner = await getCurrentCid();
      if (owner !== null) pulls = await revfsDownloadHistory.list(owner);
    } catch (error: unknown) {
      // The transfers are still worth showing when the history cannot be read.
      debugLog('FilesSection', 'RE-VFS download history unreadable:', error);
    }
    if (ticket !== latest.current) return;
    setFiles(newestFirst([
      ...transfers.map(t => transferDetails(t, usernameForCid)),
      ...pulls.map((record: RevfsDownloadRecord) => revfsDownloadDetails(record, owner)),
    ]));
  }, [registeredPeers]);

  // Initial load
  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Subscribe to file transfer completion and state change events
  useEventListeners(
    [FILE_TRANSFER_EVENTS.COMPLETED, FILE_TRANSFER_EVENTS.STATE_CHANGED, REVFS_DOWNLOAD_EVENTS.RECORDED],
    (): void => { void loadFiles(); }
  );

  // Also refresh on window focus in case events were missed while tab was inactive
  useEffect(() => {
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        void loadFiles();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return (): void => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadFiles]);

  const handleFileClick = (file: FileDetails): void => {
    setSelectedFile(file);
    setIsPreviewOpen(true);
  };

  const handleClosePreview = (): void => {
    setIsPreviewOpen(false);
    setSelectedFile(null);
  };

  const params: URLSearchParams = new URLSearchParams(location.search);
  const isFileManagerActive: boolean = params.get('section') === 'files';
  const nodeId: string | null = params.get('nodeId');
  const isHome: boolean = !isFileManagerActive && location.pathname === '/workspace' && (nodeId === null || nodeId === WORKSPACE_ROOT_ID) && params.get('showP2P') === null;
  const select: SelectNode = useSelectNode();

  const handleFileManagerClick = async (): Promise<void> => {
    // Deletes nodeId from the URL, which unmounts the editor.
    if (!(await mayLeaveEditor(confirm))) return;

    // The server, at the top level: the button names no member, so it opens
    // nobody's storage but your own. It used to open the first registered peer's.
    void navigate(fileManagerHref(location.search, { storage: { kind: 'server' }, path: '/', item: null, via: null }));
  };

  return (
    <>
      {/* The two places that are not a space: the workspace itself and its files. What was downloaded
          to this device is listed under Files when there is any; there is no heading and no "nothing yet" row. */}
      <SidebarGroup className="flex-shrink-0" data-testid="files-section">
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={isHome} aria-current={isHome ? 'page' : undefined} className={cn(rowClass(isHome), ROW_HEIGHT)} onClick={() => void select(WORKSPACE_ROOT_ID)} data-testid="sidebar-home">
                <Home className="h-4 w-4" aria-hidden="true" />
                <span>Home</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={isFileManagerActive} aria-current={isFileManagerActive ? 'page' : undefined} className={cn(rowClass(isFileManagerActive), ROW_HEIGHT)} onClick={() => void handleFileManagerClick()} data-testid="file-manager-button">
                <Folder className="h-4 w-4" aria-hidden="true" />
                <span>Files</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          {files.length > 0 && (
            <ScrollArea className="max-h-[30vh]">
              <SidebarMenu className="pl-4" aria-label="Downloaded to this device">
                {files.map((file) => (
                  <SidebarMenuItem key={file.id} data-testid={`file-item-${file.id}`}>
                    <SidebarMenuButton className={cn(rowClass(false), ROW_HEIGHT)} onClick={() => handleFileClick(file)}>
                      <FileTypeIcon name={file.name} className="h-4 w-4" />
                      <span className="truncate" title={`${file.name} (${formatBytes(file.size)})`}>{file.name}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </ScrollArea>
          )}
        </SidebarGroupContent>
      </SidebarGroup>

      <FilePreviewDialog
        file={selectedFile}
        isOpen={isPreviewOpen}
        onClose={handleClosePreview}
        failure={null}
        io={savedFileIO}
      />
    </>
  );
};
