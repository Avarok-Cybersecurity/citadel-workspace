/**
 * Where a document or file opened from the file manager goes: the chat it belongs to, with a
 * request that the chat open it there (lib/chat/recent/chat-open-request.ts). Never a copy in
 * the file manager: a chat's live document has one replica, the chat's, and a file its transfer.
 *
 * A chat is named for the reader by what the app already knows: a peer by their display name
 * (the registered peer list), a node channel by its node's name (the workspace tree), the
 * scratchpad by its title. A chat that is no longer known (an unregistered peer, a deleted node)
 * is listed with no destination, so it is shown as such rather than opened onto nothing.
 */
import { conversationHref } from '@/components/layout/sidebar/active-conversation';
import { getWorkspacePath } from '@/lib/workspace-navigation';
import { conversationKeyOf, type ChatPlace } from '@/lib/chat/recent/chat-place';
import type { ChatOpenRequest } from '@/lib/chat/recent/chat-open-request';
import type { RecentKind } from '@/lib/chat/recent/recent-items';
import { SCRATCHPAD_TITLE } from '@/lib/scratchpad/self-conversation';

export interface ChatNames {
  readonly peer: (cid: bigint) => { readonly username: string; readonly displayName: string } | null;
  readonly node: (nodeId: string) => string | null;
  /** The reader's own username, for the scratchpad's address; null until known. */
  readonly ownUsername: string | null;
}

export interface ChatDestination {
  readonly href: string;
  readonly request: ChatOpenRequest;
}

/** The route the app is on, which a conversation link is written onto. */
export interface Here {
  readonly pathname: string;
  readonly search: string;
}

/** What the chat is called on screen; null when the app no longer knows it. */
export function chatName(place: ChatPlace, names: ChatNames): string | null {
  switch (place.kind) {
    case 'peer': return names.peer(place.cid)?.displayName ?? null;
    case 'node': return names.node(place.nodeId);
    case 'scratchpad': return SCRATCHPAD_TITLE;
  }
}

function chatHref(place: ChatPlace, names: ChatNames, here: Here): string | null {
  switch (place.kind) {
    case 'peer': {
      const peer: { readonly username: string } | null = names.peer(place.cid);
      return peer === null ? null : conversationHref(here.pathname, here.search, { cid: place.cid.toString(), username: peer.username });
    }
    case 'node':
      return names.node(place.nodeId) === null ? null : getWorkspacePath({ nodeId: place.nodeId, tab: 'chat' });
    case 'scratchpad':
      return names.ownUsername === null ? null : conversationHref(here.pathname, here.search, { cid: place.cid.toString(), username: names.ownUsername });
  }
}

export function chatDestination(place: ChatPlace, item: { readonly kind: RecentKind; readonly id: string; readonly title: string }, names: ChatNames, here: Here): ChatDestination | null {
  const href: string | null = chatHref(place, names, here);
  return href === null ? null : { href, request: { conversationKey: conversationKeyOf(place), kind: item.kind, id: item.id, title: item.title } };
}
