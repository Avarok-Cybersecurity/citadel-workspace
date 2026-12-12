/**
 * A peer-group READ POSITION arriving from the internal service.
 *
 * The sibling of peer-group-reaction-inbound, with the same two rules: the GROUP KEY decides which
 * group this is, and the protocol's `peer_cid` decides who read. The envelope's `group_id` and
 * `sender_cid` are the sender's claims; trusting them would let one member move another's position.
 */
import { decodeGroupRead, type PeerGroupRead } from './group-read-codec';
import { groupKeyToId, parseGroupKey, type MessageGroupKey } from './group-key';
import { toCid } from './group-wire-variants';
import { isByteArray } from '@/lib/utils/encoding-utils';

export interface GroupReadEvent {
  groupId: string;
  readerCid: bigint;
  /** The last message they have read; null when they withdrew their position. */
  upto: string | null;
}

/** The `group:read-received` payload, or null when this is not a read position. */
export function peerGroupReadEvent(notification: Record<string, unknown>): GroupReadEvent | null {
  const raw: unknown = notification.message;
  if (!isByteArray(raw)) return null;
  const decoded: PeerGroupRead | null = decodeGroupRead(raw);
  if (!decoded) return null;
  const readerCid: bigint | null = toCid(notification.peer_cid);
  if (readerCid === null) return null;
  // Throws on a malformed key, like every other arm; group-response-service catches and logs.
  const key: MessageGroupKey = parseGroupKey(notification.group_key);
  return { groupId: groupKeyToId(key), readerCid, upto: decoded.read.upto };
}
