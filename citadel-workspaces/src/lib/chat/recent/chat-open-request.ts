/**
 * A document or file to open in a chat once that chat is on screen: what the file manager's
 * Recently opened and its peer view ask for before they navigate to the chat.
 *
 * The chat opens it as its own Recent menu would (useP2PTabs' handleOpenDocument, the transfer's
 * open): the same live document, in that chat's document view, never a copy kept elsewhere. One
 * request is held at a time, for one conversation; the chat with that key takes it, so a request
 * for another chat is left for that chat and a later request replaces an unanswered one.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { RecentKind } from './recent-items';

export interface ChatOpenRequest {
  readonly conversationKey: string;
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string;
}

export interface ChatOpenRequests {
  ask: (request: ChatOpenRequest) => void;
  /** The request for `conversationKey`, removed as it is returned; null when there is none for it. */
  take: (conversationKey: string) => ChatOpenRequest | null;
  subscribe: (listener: () => void) => () => void;
}

export function chatOpenRequests(): ChatOpenRequests {
  const held: ValueStore<ChatOpenRequest | null> = createValueStore<ChatOpenRequest | null>('chat-open-request', null);
  return {
    ask: (request: ChatOpenRequest): void => held.set(request),
    take: (conversationKey: string): ChatOpenRequest | null => {
      const request: ChatOpenRequest | null = held.get();
      if (request === null || request.conversationKey !== conversationKey) return null;
      held.set(null);
      return request;
    },
    subscribe: held.subscribe,
  };
}

/** The app's one channel from the file manager to the chats. */
export const appChatOpenRequests: ChatOpenRequests = chatOpenRequests();
