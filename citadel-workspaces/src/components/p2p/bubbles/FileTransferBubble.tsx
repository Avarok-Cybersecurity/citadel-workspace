import { useContext, useMemo } from 'react';
import { X, Check } from 'lucide-react';
import { getBubbleStyles, BUBBLE_BOX, BUBBLE_MAX_WIDTH, type FileTransferBubbleProps } from './types';
import { BubbleColumn } from './BubbleColumn';
import { BUBBLE_ROW } from './BubbleStand';
import { debugLog } from '@/lib/debug-config';
import { formatBytes, getStatusContent } from './file-transfer-helpers';
import { FileTypeIcon } from '@/lib/file-icons/file-icon';
import type { StatusContent } from '@/components/p2p/bubbles/file-transfer-helpers';
import { useTransferView } from '../hooks/useTransferView';
import { TransferProgressBar } from './TransferProgressBar';
import type { TransferView } from '@/lib/file-transfer/transfer-view';
import { safeThumbnail } from '@/lib/received-files/image-preview';
import { TransferPicture } from './TransferPicture';
import { ResendLostFile } from './ResendLostFile';
import { TransferReaderContext, type TransferReader } from '@/components/chat/attachments/attachment-io';
import { useChatFileOpening, type ChatFileOpening, type ChatFileSource } from '@/components/chat/attachments/use-chat-file-opening';
import { ChatFileMenu } from '@/components/chat/attachments/ChatFileMenu';
import { ChatFileOpened } from '@/components/chat/attachments/ChatFileOpened';

/**
 * FileTransferBubble - Displays file transfer messages with state-dependent UI
 *
 * States (sender view):
 * - queued: "Will send when {name} is online" + Cancel button
 * - pending: "Waiting for acceptance..." + Cancel button
 * - transferring: "Starting to send…" until the first group is acknowledged, then a progress bar
 * - complete: "Sent successfully"
 * - declined: "Transfer declined"
 * - cancelled: "Transfer cancelled"
 * - expired: "Request expired"
 * - error: Error message
 *
 * States (receiver view):
 * - pending: Accept/Decline buttons
 * - transferring: "Starting download…" until the first group arrives, then "Downloading..." + progress bar
 * - complete: "Downloaded" (clickable: opens in the app that opens it, else saves a copy through
 *   the browser; its menu, on a button and on right-click, offers both)
 * - declined: "You declined this file"
 * - cancelled: "Sender cancelled transfer"
 */
export function FileTransferBubble({ onAccept, onDecline, onCancel, onOpen, ...props }: FileTransferBubbleProps): JSX.Element {
  const { message, isOwn } = props;
  const view: TransferView = useTransferView(message, isOwn ? 'sent' : 'received');
  const state: string = view.state;
  const isFailed: boolean = message.status === 'failed' || state === 'error';
  const bubbleStyles: string = getBubbleStyles(isOwn, isFailed);

  // DEBUG: Log to understand why Accept/Decline may not show
  debugLog('FileTransferBubble', '[FileTransferBubble] Debug:', {
    isOwn,
    state,
    sender_cid: message.sender_cid,
    recipient_cid: message.recipient_cid,
    transfer_id: message.transfer_id,
    fileName: message.file_name
  });
  const progress: number = view.progress;
  const fileName: string = message.file_name || 'Unknown file';
  const fileSize: number = message.file_size || 0;
  const fileType: string = message.file_type || 'application/octet-stream';

  const status: StatusContent = getStatusContent(state, isOwn, view.reason, view.resuming, view.progress);
  // The offer's thumbnail is the sender's string: drawn only when it is an inline raster picture.
  const thumbnail: string | null = safeThumbnail(message.file_thumbnail);

  // By transfer, not by path: a direct P2P transfer has no virtual_path, so the
  // click required one and did nothing while the hint said it would open.
  const transferId: string | undefined = status.clickable ? message.transfer_id : undefined;
  const readTransfer: TransferReader | null = useContext(TransferReaderContext);
  const download: (() => void) | null = useMemo((): (() => void) | null => (transferId && onOpen ? (): void => onOpen(transferId) : null), [transferId, onOpen]);
  const read: (() => Promise<Uint8Array>) | null = useMemo((): (() => Promise<Uint8Array>) | null => (
    transferId && readTransfer ? (): Promise<Uint8Array> => readTransfer(transferId) : null
  ), [transferId, readTransfer]);
  const source: ChatFileSource = useMemo((): ChatFileSource => (
    { name: fileName, mime: fileType, fileId: `chat-transfer:${transferId ?? ''}`, read, download }
  ), [fileName, fileType, transferId, read, download]);
  const opening: ChatFileOpening = useChatFileOpening(source);

  const handleAccept = (e: React.MouseEvent): void => {
    e.stopPropagation();
    if (onAccept && message.transfer_id) {
      onAccept(message.transfer_id);
    }
  };

  const handleDecline = (e: React.MouseEvent): void => {
    e.stopPropagation();
    if (onDecline && message.transfer_id) {
      onDecline(message.transfer_id);
    }
  };

  const handleCancel = (e: React.MouseEvent): void => {
    e.stopPropagation();
    if (onCancel && message.transfer_id) {
      onCancel(message.transfer_id);
    }
  };

  const header: JSX.Element = (
        <div className="flex items-start gap-3 mb-2">
          {/* File icon with thumbnail support */}
          <div className="p-2 rounded bg-foreground/10 flex-shrink-0">
            {thumbnail !== null ? (
              <img
                src={thumbnail}
                alt={fileName}
                className="h-10 w-10 object-cover rounded"
              />
            ) : (
              <FileTypeIcon name={fileName} className="h-5 w-5" />
            )}
          </div>

          {/* File details */}
          <div className="flex-1 min-w-0">
            <p className="font-medium text-sm truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-xs">
              <span>{formatBytes(fileSize)}</span>
            </div>
          </div>
        </div>
  );

  return (
    <div className={`${BUBBLE_ROW} ${BUBBLE_MAX_WIDTH}`}>
      <BubbleColumn {...props}>
        <div
          data-testid="file-transfer-bubble"
          data-transfer-state={state}
          data-is-own={String(isOwn)}
          className={`${BUBBLE_BOX} ${bubbleStyles}`}
        >
          <div>
            <TransferPicture message={message} isOwn={isOwn} />
            {/* File info header. A button only when a finished download can be opened: the bubble
                used to be a role="button" in every state, around the Accept/Decline/Cancel buttons
                (a button inside a button, and a focus stop that did nothing). */}
            {status.clickable ? (
              <div className="flex items-start gap-1" onContextMenu={opening.onContextMenu}>
                <button type="button" onClick={opening.activate} data-testid="file-transfer-open" className="min-w-0 flex-1 text-left cursor-pointer hover:opacity-90 transition-opacity">
                  {header}
                </button>
                <ChatFileMenu name={fileName} opening={opening} download={download} />
              </div>
            ) : header}

            {/* Status section */}
            <div className="flex items-center gap-2 mb-2">
              <span className="grid h-4 w-4 shrink-0 place-items-center" aria-hidden="true">{status.icon}</span>
              <span className="text-xs">{status.text}</span>
            </div>

            {/* Progress bar */}
            {status.showProgress && (
              <TransferProgressBar percent={progress} doneBytes={fileSize * progress / 100} totalBytes={fileSize} label={`Transfer of ${fileName}`} onPrimary={isOwn} />
            )}

            {/* Action buttons */}
            {status.showAcceptDecline && (
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={handleAccept}
                  data-testid="file-transfer-accept"
                  className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 bg-success/20 hover:bg-success/30 text-success-emphasis rounded text-sm transition-colors"
                >
                  <Check className="h-4 w-4" />
                  Accept
                </button>
                <button
                  type="button"
                  onClick={handleDecline}
                  className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 bg-destructive/20 hover:bg-destructive/30 text-destructive-emphasis rounded text-sm transition-colors"
                >
                  <X className="h-4 w-4" />
                  Decline
                </button>
              </div>
            )}

            {status.showCancel && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleCancel}
                  className={`w-full flex items-center justify-center gap-1 px-3 py-1.5 rounded text-sm transition-colors border ${
                    // On the sender's own bubble (bg-primary) the label takes the bubble's own
                    // foreground; muted-on-primary measured 1.94:1 (UX review, finding 5).
                    isOwn ? 'border-primary-foreground/40 text-primary-foreground hover:bg-primary-foreground/10' : 'border-border text-foreground hover:bg-foreground/5'
                  }`}
                >
                  <X className="h-4 w-4" />
                  Cancel send
                </button>
              </div>
            )}

            {isOwn && view.resendable && message.transfer_id && <ResendLostFile transferId={message.transfer_id} />}

            {/* What a click on a finished download does. It is downloaded already: with no app to
                open it, a click saves a copy through the browser, and "Click to download" under
                "Downloaded" said the opposite of the line above it. */}
            {status.clickable && (
              <p className="text-xs mt-1">{opening.menu.open === null ? 'Click to save a copy' : `Click to open in ${opening.menu.open.name}`}</p>
            )}
            <ChatFileOpened source={source} opening={opening} />
          </div>
        </div>
      </BubbleColumn>
    </div>
  );
}
