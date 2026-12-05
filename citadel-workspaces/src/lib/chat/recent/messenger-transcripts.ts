/**
 * A direct chat's whole stored transcript, from the messenger: the messages it holds in memory and
 * every stored page. The pane reads a page at a time; the file manager needs every message that
 * shared a document, however far back.
 */
import { P2PMessengerManager } from '@/lib/p2p/p2p-messenger-manager';
import type { ConversationMetadata, MessagePage, P2PMessage } from '@/lib/p2p/p2p-types';
import type { ChatTranscripts } from './shared-documents';
import type { NamingMessage } from './named-items';

/** The parts of the messenger this reads. */
export type TranscriptSource = Pick<P2PMessengerManager, 'waitForReady' | 'getConversation' | 'getConversationMetadata' | 'loadMessagePage'>;

export function messengerTranscripts(messenger: TranscriptSource): ChatTranscripts {
  return {
    all: async (peerCid: bigint): Promise<readonly P2PMessage[]> => {
      await messenger.waitForReady();
      const held: readonly P2PMessage[] = messenger.getConversation(peerCid)?.messages ?? [];
      const metadata: ConversationMetadata | null = await messenger.getConversationMetadata(peerCid);
      if (metadata === null) return held;
      const numbers: number[] = Array.from({ length: metadata.latestPage + 1 }, (_: unknown, i: number): number => i);
      const pages: (MessagePage | null)[] = await Promise.all(numbers.map((n: number): Promise<MessagePage | null> => messenger.loadMessagePage(peerCid, n)));
      return [...held, ...pages.flatMap((p: MessagePage | null): P2PMessage[] => p?.messages ?? [])];
    },
  };
}

/** The app's transcripts: the messenger is the one the chats use, reached when first read. */
export const appTranscripts: ChatTranscripts = {
  all: (peerCid: bigint): Promise<readonly NamingMessage[]> => messengerTranscripts(P2PMessengerManager.getInstance()).all(peerCid),
};
