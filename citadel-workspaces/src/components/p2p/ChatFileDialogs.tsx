import { FilePreviewDialog } from '@/components/layout/sidebar/FilePreviewDialog';
import { useBrowserSavedFileIO, type SavedFileIO } from '@/lib/received-files/saved-file-io';
import { FileTransferModal } from './FileTransferModal';
import type { ChatFileSend } from './hooks/use-chat-file-send';
import type React from 'react';
import type { FilePort } from '@/lib/chat/transport/chat-transport';
import type { TestIdAttribute } from '@/components/chat/pane/pane-test-ids';
import { AlwaysAcceptDialog } from './AlwaysAcceptDialog';
import { useAlwaysAcceptPrompt, type AlwaysAcceptPrompt } from './hooks/useAlwaysAcceptPrompt';

/** The once-per-peer "always accept?" on a peer's first file offer. */
function PeerAlwaysAccept({ peerCid, peerName, accept }: { peerCid: bigint; peerName: string; accept: (transferId: string) => Promise<void> }): JSX.Element {
  const prompt: AlwaysAcceptPrompt = useAlwaysAcceptPrompt(peerCid, accept);
  return <AlwaysAcceptDialog prompt={prompt} peerName={peerName} />;
}

/**
 * The file dialogs of a conversation: sending one (the paperclip), a received one that could not
 * be opened, and, with one peer, the once-per-peer "always accept?" on their first offer.
 * With one peer the paperclip opens the send dialog, whose native-picker and storage paths
 * address that peer; with many it opens the browser's picker, and the picked file is staged in
 * the composer like a dropped one, to go with the next Send.
 */
export function ChatFileDialogs({ send, files, picker, peerName }: { send: ChatFileSend; files: FilePort; picker: TestIdAttribute; peerName: string }): JSX.Element {
  const savedFileIO: SavedFileIO = useBrowserSavedFileIO();
  const { fileTransfer } = send;
  const onPicked = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const files: File[] = Array.from(e.target.files ?? []);
    e.target.value = ''; // so picking the same file again still fires a change
    send.staged.add(files);
  };
  return (
    <>
      {files.dialogKey !== null
        ? <FileTransferModal isOpen={send.dialogOpen} onClose={send.closeDialog} onSendFile={fileTransfer.handleSendFile} peerCid={files.dialogKey} />
        : <input ref={send.pickerRef} type="file" multiple className="hidden" onChange={onPicked} aria-hidden="true" tabIndex={-1} {...picker} />}
      <FilePreviewDialog file={fileTransfer.openedFile} isOpen={fileTransfer.openedFile !== null} onClose={fileTransfer.closeOpenedFile} failure={fileTransfer.openFailure} io={savedFileIO} />
      {files.dialogKey !== null && <PeerAlwaysAccept peerCid={BigInt(files.dialogKey)} peerName={peerName} accept={fileTransfer.handleAcceptTransfer} />}
    </>
  );
}
