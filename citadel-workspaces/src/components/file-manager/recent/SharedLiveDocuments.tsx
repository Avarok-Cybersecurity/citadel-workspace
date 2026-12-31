/**
 * The live documents shared in the direct chat with the peer whose storage is open, above that
 * storage's top folder. Both peers see the same list (each reads their own copy of the chat's
 * transcript), and each opens the chat's live document, the same one the chat shows.
 */
import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import type { ChatTranscripts } from '@/lib/chat/recent/shared-documents';
import type { StoragePeer } from '../storage-peers';
import type { ChatDestination, ChatNames } from '../chat-destination';
import { OpenedList } from './OpenedList';
import { sharedRows, type OpenedRow } from './opened-rows';
import { useChatNames } from './use-chat-names';
import { useOpenInChat } from './use-open-in-chat';
import { useSharedDocuments, type SharedDocumentsState } from './use-shared-documents';

interface SharedLiveDocumentsProps {
  readonly transcripts: ChatTranscripts;
  readonly peerCid: bigint;
  readonly peers: readonly StoragePeer[];
  /** With none shared yet: say what will be listed, or draw nothing. */
  readonly whenEmpty: 'say' | 'nothing';
}

export function SharedLiveDocuments({ transcripts, peerCid, peers, whenEmpty }: SharedLiveDocumentsProps): JSX.Element | null {
  const { documents, failure }: SharedDocumentsState = useSharedDocuments(transcripts, peerCid);
  const names: ChatNames = useChatNames(peers);
  const open: (destination: ChatDestination) => void = useOpenInChat();
  const { pathname, search } = useLocation();
  const rows: readonly OpenedRow[] | null = useMemo(
    (): readonly OpenedRow[] | null => (documents === null ? null : sharedRows(peerCid, documents, names, { pathname, search })),
    [documents, peerCid, names, pathname, search],
  );
  if (whenEmpty === 'nothing' && failure === null && (rows === null || rows.length === 0)) return null;
  return (
    <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border">
      <OpenedList
        heading="Live documents" intro="Shared in your chat. Each opens there, where you both edit it."
        rows={rows} failure={failure} empty="Live documents shared in your chat will be listed here."
        verb="Shared" onOpen={open} testId="fm-shared-live"
      />
    </div>
  );
}
