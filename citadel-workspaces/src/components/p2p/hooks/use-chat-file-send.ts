import { useRef, useState, type RefObject } from 'react';
import { useP2PFileTransfer } from './useP2PFileTransfer';
import { dropUnavailableReason } from '../drop-unavailable';
import { useStagedFiles, type StagedFilesView } from './use-staged-files';
import type { FilePort } from '@/lib/chat/transport/chat-transport';

type FileTransfer = ReturnType<typeof useP2PFileTransfer>;

export interface ChatFileSend {
  /** Transfers and their actions, for the message list. */
  fileTransfer: FileTransfer;
  dialogOpen: boolean;
  /** The send dialog where one peer is addressed; the browser's picker (`pickerRef`) otherwise. */
  openDialog: () => void;
  /** The file input a conversation of many picks from, clicked within the paperclip's own press. */
  pickerRef: RefObject<HTMLInputElement>;
  closeDialog: () => void;
  /** Files waiting in the composer for Send: a drop and the many-peer picker add to it. */
  staged: StagedFilesView;
  /** Props for the conversation's drop target. */
  drop: { onFiles: (files: readonly File[]) => void; unavailable: string | null };
}

/**
 * How a file leaves this conversation: the paperclip's dialog and the composer's staged files are
 * two doors to one send entry (`handleSendFile`). A drop does not send: it stages the files, and
 * the composer's Send sends them (owner, 2026-12-03). The entry toasts its own failures, and a
 * file that failed stays staged.
 */
export function useChatFileSend(params: { conversationKey: string; files: FilePort | null; recipient: string; viewingDocument: boolean; paused: boolean }): ChatFileSend {
  const fileTransfer: FileTransfer = useP2PFileTransfer({ files: params.files, recipient: params.recipient });
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const pickerRef: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const staged: StagedFilesView = useStagedFiles(params.conversationKey, fileTransfer.handleSendFile);
  return {
    fileTransfer,
    dialogOpen,
    pickerRef,
    // Synchronous: a browser opens its picker only inside the user's own click.
    openDialog: (): void => { if (params.files?.dialogKey === null) pickerRef.current?.click(); else setDialogOpen(true); },
    closeDialog: (): void => setDialogOpen(false),
    staged,
    drop: {
      onFiles: staged.add,
      unavailable: dropUnavailableReason({ carriesFiles: params.files !== null, viewingDocument: params.viewingDocument, paused: params.paused }),
    },
  };
}
