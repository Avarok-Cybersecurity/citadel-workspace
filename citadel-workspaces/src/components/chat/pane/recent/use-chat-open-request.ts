/**
 * Opens what the file manager asked this chat to open (lib/chat/recent/chat-open-request.ts):
 * on arrival, and when a request comes while the chat is already on screen. A document opens in
 * this chat's document view as a tap on its message would; a file opens as its card would.
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import { appChatOpenRequests, type ChatOpenRequest } from '@/lib/chat/recent/chat-open-request';
import type { ChatDocumentLink } from '@/components/p2p/hooks/useP2PTabs';

interface Openers {
  readonly document: (link: ChatDocumentLink) => void;
  readonly file: (transferId: string) => void;
}

export function useChatOpenRequest(conversationKey: string, openDocument: Openers['document'], openFile: Openers['file']): void {
  // The openers change identity between renders; the subscription is per conversation.
  const openers: MutableRefObject<Openers> = useRef<Openers>({ document: openDocument, file: openFile });
  openers.current = { document: openDocument, file: openFile };
  useEffect((): (() => void) => {
    const answer = (): void => {
      const request: ChatOpenRequest | null = appChatOpenRequests.take(conversationKey);
      if (request === null) return;
      if (request.kind === 'document') openers.current.document({ documentId: request.id, title: request.title });
      else openers.current.file(request.id);
    };
    answer();
    return appChatOpenRequests.subscribe(answer);
  }, [conversationKey]);
}
