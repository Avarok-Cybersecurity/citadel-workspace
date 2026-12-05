/**
 * The rows of Recently opened and of a peer view's live documents: what each is, the chat it is
 * in by name, and where opening it goes (chat-destination.ts). Pure.
 */
import type { OpenedAcross } from '@/lib/chat/recent/recent-index';
import type { RecentKind, NamedItem } from '@/lib/chat/recent/recent-items';
import { chatDestination, chatName, type ChatDestination, type ChatNames, type Here } from '../chat-destination';

export interface OpenedRow {
  readonly key: string;
  readonly kind: RecentKind;
  readonly id: string;
  readonly title: string;
  /** The chat's name; null when the app no longer knows the chat. */
  readonly chat: string | null;
  /** Wall-clock milliseconds: when it was opened, or for a live document when it was shared. */
  readonly at: number;
  /** Null when there is no chat to open it in any more. */
  readonly destination: ChatDestination | null;
}

export function openedRows(items: readonly OpenedAcross[], names: ChatNames, here: Here): OpenedRow[] {
  return items.map((item: OpenedAcross): OpenedRow => ({
    key: `${item.kind}:${item.id}`, kind: item.kind, id: item.id, title: item.title, chat: chatName(item.place, names), at: item.openedAt,
    destination: chatDestination(item.place, item, names, here),
  }));
}

/** A peer view's live documents: each opens in the direct chat with that peer. */
export function sharedRows(peerCid: bigint, documents: readonly NamedItem[], names: ChatNames, here: Here): OpenedRow[] {
  const place: { readonly kind: 'peer'; readonly cid: bigint } = { kind: 'peer', cid: peerCid };
  return documents.map((d: NamedItem): OpenedRow => ({
    key: `document:${d.id}`, kind: 'document', id: d.id, title: d.title, chat: chatName(place, names), at: d.namedAt,
    destination: chatDestination(place, d, names, here),
  }));
}
