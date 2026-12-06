/**
 * The file manager's dialogs and its hidden file picker.
 */
import { StorageLimitModal } from './StorageLimitModal';
import { RevfsDisabledModal } from './RevfsDisabledModal';
import { MoveToDialog } from './MoveToDialog';
import { ShareLinkDialog } from '@/components/share/ShareLinkDialog';
import { FilePreviewDialog } from '@/components/layout/sidebar/FilePreviewDialog';
import { useBrowserSavedFileIO, type SavedFileIO } from '@/lib/received-files/saved-file-io';
import type { UseFileManagerContentResult } from './useFileManagerContent';
import type { FileManagerView } from './useFileManagerView';

export function FileManagerModals({ fm, v }: { fm: UseFileManagerContentResult; v: FileManagerView }): JSX.Element {
  const savedFileIO: SavedFileIO = useBrowserSavedFileIO();
  return (
    <>
      <input
        ref={fm.fileInputRef}
        type="file"
        className="hidden"
        multiple
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          if (e.target.files?.length) {
            void fm.handleDrop(fm.takeUploadTarget(), e.target.files);
            e.target.value = '';
          }
        }}
      />

      <StorageLimitModal
        isOpen={fm.storageLimitModalOpen}
        onClose={() => fm.setStorageLimitModalOpen(false)}
        usedBytes={fm.storageUsed}
        quotaBytes={fm.storageQuota}
        attemptedFileSize={fm.attemptedFileSize}
        onManageStorage={() => fm.place.openFolder('/')}
      />

      <RevfsDisabledModal
        // Opened only on a refused offer (useDropUpload), whose reason it shows.
        isOpen={fm.revfsDisabledModalOpen && fm.storageOffer.kind === 'refused'}
        onClose={() => fm.setRevfsDisabledModalOpen(false)}
        reason={fm.revfsDisabledReason}
        explanation={fm.storageOffer.kind === 'refused' ? fm.storageOffer.reason : ''}
        peer={fm.selectedPeerCid !== null && fm.myCid !== null ? { cid: fm.selectedPeerCid, name: fm.peerName, self: fm.myCid } : null}
      />

      {fm.tree && <MoveToDialog tree={fm.tree} nodes={v.moving} onMove={(nodes, to) => { void fm.handleMove(nodes, to); }} onClose={v.closeMove} />}
      <ShareLinkDialog subjects={v.sharing} onClose={v.closeShare} />

      <FilePreviewDialog
        file={fm.shownFile}
        isOpen={fm.shownFile !== null}
        onClose={() => fm.setShownFile(null)}
        failure={null}
        io={savedFileIO}
      />
    </>
  );
}
