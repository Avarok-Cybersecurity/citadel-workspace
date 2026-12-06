/**
 * The live documents shared in the direct chat with the peer whose storage is open, read from the
 * chat's transcript (lib/chat/recent/shared-documents.ts). A failed read is said, never "none".
 */
import { useEffect, useState } from 'react';
import { sharedDocuments, type ChatTranscripts } from '@/lib/chat/recent/shared-documents';
import type { NamingMessage } from '@/lib/chat/recent/named-items';
import type { NamedItem } from '@/lib/chat/recent/recent-items';

export interface SharedDocumentsState {
  /** Null until read. */
  readonly documents: readonly NamedItem[] | null;
  readonly failure: string | null;
}

const UNREAD: SharedDocumentsState = { documents: null, failure: null };

export function useSharedDocuments(transcripts: ChatTranscripts, peerCid: bigint | null): SharedDocumentsState {
  const [state, setState] = useState<SharedDocumentsState>(UNREAD);
  useEffect((): (() => void) | undefined => {
    setState(UNREAD);
    if (peerCid === null) return undefined;
    let live: boolean = true;
    transcripts.all(peerCid).then(
      (messages: readonly NamingMessage[]): void => { if (live) setState({ documents: sharedDocuments(messages), failure: null }); },
      (error: unknown): void => {
        if (live) setState({ documents: null, failure: `Live documents could not be read: ${error instanceof Error ? error.message : String(error)}` });
      },
    );
    return (): void => { live = false; };
  }, [transcripts, peerCid]);
  return state;
}
