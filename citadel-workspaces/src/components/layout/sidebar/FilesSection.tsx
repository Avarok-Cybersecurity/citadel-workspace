import { Folder } from "lucide-react";
import { rowClass } from './selected-row';
import { ROW_HEIGHT } from './sidebar-row-layout';
import { SECTION } from './SectionHeading';
import { cn } from '@/lib/utils';
import { mayLeaveEditor } from '@/lib/leave-editor';
import { useConfirm } from '@/components/shared/confirm-dialog';
import { useState } from "react";
import type { FileDetails } from './file-details';
import { useDownloadedFiles } from './use-downloaded-files';
import { RecentFiles } from './RecentFiles';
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
import { FILE_MANAGER_SECTION } from '@/lib/workspace-navigation';
import type { NavigateFunction } from 'react-router';

export const FilesSection: () => JSX.Element = (): JSX.Element => {
  const files: FileDetails[] = useDownloadedFiles();
  const [selectedFile, setSelectedFile] = useState<FileDetails | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const navigate: NavigateFunction = useNavigate();
  const location: ReturnType<typeof useLocation> = useLocation();
  const savedFileIO: SavedFileIO = useBrowserSavedFileIO();

  const handleFileClick = (file: FileDetails): void => {
    setSelectedFile(file);
    setIsPreviewOpen(true);
  };

  const handleClosePreview = (): void => {
    setIsPreviewOpen(false);
    setSelectedFile(null);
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
      {/* Files is the sidebar's last row, under Conversations (owner, 2026-12-14), and what was downloaded to
          this device hangs under it, inside its row, when there is any. No heading and no "nothing yet" row. */}
      <SidebarGroup className={SECTION} data-testid="files-section">
        <SidebarGroupContent>
          <SidebarMenu className="gap-[2px]">
            <SidebarMenuItem>
              <SidebarMenuButton isActive={isFileManagerActive} aria-current={isFileManagerActive ? 'page' : undefined} className={cn(rowClass(isFileManagerActive), ROW_HEIGHT)} onClick={() => void handleFileManagerClick()} data-testid="file-manager-button">
                <Folder className="!size-[18px]" aria-hidden="true" />
                <span>Files</span>
              </SidebarMenuButton>
              <RecentFiles files={files} onOpen={handleFileClick} />
            </SidebarMenuItem>
          </SidebarMenu>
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
