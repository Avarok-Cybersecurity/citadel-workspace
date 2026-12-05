/**
 * Which chat a recently opened document was opened in, as much as is needed to go back to it:
 * a direct chat by the peer's CID, a node channel by its node (the page it is on) and channel,
 * the scratchpad by the account's own CID.
 *
 * The conversation key that drafts, settings and each chat's recent list are kept under is
 * derived from it here, once, so the key a transport writes and the key the cross-chat index
 * names cannot come to differ. A peer group keeps no recent list (it has no documents).
 */

export type ChatPlace =
  | { readonly kind: 'peer'; readonly cid: bigint }
  | { readonly kind: 'node'; readonly nodeId: string; readonly channelId: string }
  | { readonly kind: 'scratchpad'; readonly cid: bigint };

export function conversationKeyOf(place: ChatPlace): string {
  switch (place.kind) {
    case 'peer': return place.cid.toString();
    case 'node': return `node:${place.channelId}`;
    case 'scratchpad': return `scratchpad:${place.cid.toString()}`;
  }
}

/** The place as it is kept (CBOR: a CID stays a bigint). */
export type KeptPlace =
  | { kind: 'peer'; cid: bigint }
  | { kind: 'node'; node_id: string; channel_id: string }
  | { kind: 'scratchpad'; cid: bigint };

export function keptPlace(place: ChatPlace): KeptPlace {
  if (place.kind === 'node') return { kind: 'node', node_id: place.nodeId, channel_id: place.channelId };
  return { kind: place.kind, cid: place.cid };
}

const SHAPE: string = 'a chat named by the recently opened list is not in the shape this client writes';

export function readPlace(raw: unknown): ChatPlace {
  if (typeof raw !== 'object' || raw === null) throw new Error(SHAPE);
  const p: Record<string, unknown> = raw as Record<string, unknown>;
  if ((p.kind === 'peer' || p.kind === 'scratchpad') && typeof p.cid === 'bigint' && p.cid > 0n) return { kind: p.kind, cid: p.cid };
  if (p.kind === 'node' && typeof p.node_id === 'string' && p.node_id !== '' && typeof p.channel_id === 'string' && p.channel_id !== '') {
    return { kind: 'node', nodeId: p.node_id, channelId: p.channel_id };
  }
  throw new Error(SHAPE);
}
