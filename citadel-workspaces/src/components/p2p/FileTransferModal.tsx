import { useEffect } from 'react';
import { conversationKeyOf } from '@/lib/chat/recent/chat-place';
import { fileChosenIn } from '@/lib/chat/chosen-files';
import { scopedDraftKey } from '@/lib/chat/draft-store';
import { offlineHoldNote } from '@/lib/file-transfer/send-queue';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Paperclip, Upload, Lock } from 'lucide-react';
import { useFileTransfer } from './useFileTransfer';
import { FileDropZone } from './FileDropZone';

interface FileTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendFile: (file: File) => Promise<void>;
  peerCid: string;
}

export function FileTransferModal({
  isOpen,
  onClose,
  onSendFile,
  peerCid,
}: FileTransferModalProps): JSX.Element {
  const {
    selectedFile,
    previewUrl,
    isDragging,
    isSending,
    isPickingFile,
    error,
    nativePickerAvailable,
    fileInputRef,
    maxFileSizeBytes,
    ceilingFailure,
    isStoring,
    formatBytes,
    handleDrop,
    handleDragOver,
    handleDragLeave,
    handleInputChange,
    handleBrowseClick,
    handleNativePickerClick,
    handleRemoveFile,
    handleSend,
    storageRefusal,
    handleSendToStorage,
    handleClose,
  } = useFileTransfer({ onClose, onSendFile, peerCid, isOpen });

  const chosen: boolean = selectedFile !== null;
  useEffect((): (() => void) | undefined => (chosen ? fileChosenIn(scopedDraftKey(conversationKeyOf({ kind: 'peer', cid: BigInt(peerCid) }))) : undefined), [chosen, peerCid]);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      {/* On a phone, centred in what is visible (keyboard-inset.ts), not in the layout viewport the keyboard covers. */}
      <DialogContent className="bg-background border-surface text-foreground sm:max-w-md max-md:top-[calc(var(--app-top,0px)+var(--app-height,100dvh)/2)] max-md:max-h-[calc(var(--app-height,100dvh)-2rem)]">
        <DialogHeader>
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 rounded-lg bg-primary/20">
              <Paperclip className="h-5 w-5 text-primary-accent" />
            </div>
            <DialogTitle className="text-lg font-semibold">Send file</DialogTitle>
          </div>
          <DialogDescription className="text-muted-foreground">
            Sent over the Citadel protocol, encrypted end to end. {maxFileSizeBytes === null ? 'Checking how large a file your agent takes…' : `Maximum size: ${formatBytes(maxFileSizeBytes)}`}
          </DialogDescription>
          <p className="text-xs text-muted-foreground" data-testid="offline-hold-note">{offlineHoldNote()}</p>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <FileDropZone
            selectedFile={selectedFile}
            previewUrl={previewUrl}
            isDragging={isDragging}
            isSending={isSending || isStoring}
            isPickingFile={isPickingFile}
            nativePickerAvailable={nativePickerAvailable}
            maxFileSizeBytes={maxFileSizeBytes}
            formatBytes={formatBytes}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onBrowseClick={handleBrowseClick}
            onNativePickerClick={handleNativePickerClick}
            onRemoveFile={handleRemoveFile}
          />

          <input
            ref={fileInputRef}
            type="file"
            onChange={handleInputChange}
            className="hidden"
          />

          {/* Always present, so a screen reader announces the text when it arrives. */}
          <p role="status" className={ceilingFailure ? 'text-sm text-warning-emphasis bg-warning/10 p-2 rounded' : 'sr-only'}>
            {ceilingFailure ?? ''}
          </p>

          {error && (
            <p role="alert" className="text-sm text-destructive-emphasis bg-destructive/10 p-2 rounded">
              {error}
            </p>
          )}
        </div>

        {/* Send is the one way to send (owner, "One way to send files"); it stays the primary action. */}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="ghost"
            onClick={handleClose}
            disabled={isSending || isStoring}
            className="text-muted-foreground hover:text-foreground hover:bg-foreground/5 max-sm:h-[44px] max-sm:w-full"
          >
            Cancel
          </Button>
          <Button
            data-testid="file-send"
            onClick={handleSend}
            disabled={!selectedFile || isSending || isStoring}
            className="text-primary-foreground bg-primary max-sm:h-[44px] max-sm:w-full"
          >
            {isSending ? 'Sending...' : (
              <span className="flex items-center gap-2">
                <Upload className="h-4 w-4" />
                Send
              </span>
            )}
          </Button>
        </DialogFooter>

        {/* Not a way of sending: a separate, explicit act that leaves an encrypted copy in the storage
            you share, which they fetch later from your device (lib/revfs/send-to-their-storage).
            Set apart below a rule, in the secure tone with a lock, and named for what it does. */}
        <div className="space-y-1.5 border-t border-border pt-4" data-testid="storage-copy-section">
          <Button
            variant="outline"
            onClick={handleSendToStorage}
            disabled={!selectedFile || isSending || isStoring || storageRefusal !== null}
            aria-describedby="send-to-storage-help"
            data-testid="send-to-their-storage"
            className="h-auto min-h-[44px] w-full whitespace-normal border-success/40 bg-success/10 text-success-emphasis hover:bg-success/20 hover:text-success-emphasis"
          >
            <span className="flex items-center gap-2 text-left">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              {isStoring ? 'Saving the encrypted copy…' : 'Save encrypted copy to shared storage'}
            </span>
          </Button>
          <p id="send-to-storage-help" className="text-xs text-muted-foreground">
            They can open it later from File Manager, by asking your device, so you need to be online then.
          </p>
          {selectedFile && storageRefusal && (
            <p className="text-xs text-muted-foreground" data-testid="storage-refusal">{storageRefusal}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
