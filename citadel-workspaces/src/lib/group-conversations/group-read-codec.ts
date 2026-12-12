/**
 * A peer-group READ POSITION: how far one member has read the group ("up to and including this
 * message"), or `null` when they withdraw it because they stopped sending read receipts. Sent over
 * the same `GroupMessage` transport as chat, so it is encrypted for the group's members as chat is,
 * and relayed by the server, which never reads it.
 *
 * Follows group-reaction-codec's rule for a non-chat body: no `content`, `control`, `reaction` or
 * `file_share` field, so a build that predates it decodes it as none of those and drops it.
 * The envelope's `sender_cid` is the sender's claim and is NOT who read; the inbound side takes the
 * reader from the protocol's `peer_cid`.
 */
import { encode as cborEncode, decode as cborDecode } from 'cbor-x';

export interface PeerGroupRead {
  group_id: string;
  message_id: string;
  sender_cid: bigint;
  timestamp: number;
  read: { upto: string | null };
}

export function encodeGroupRead(message: PeerGroupRead): Uint8Array {
  return cborEncode(message);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Null for anything that is not a well-formed read envelope, including chat, control and reactions. */
export function decodeGroupRead(bytes: Uint8Array): PeerGroupRead | null {
  try {
    const decoded: Record<string, unknown> | null = asRecord(cborDecode(bytes));
    const read: Record<string, unknown> | null = asRecord(decoded?.read);
    if (decoded === null || read === null) return null;
    if (typeof decoded.group_id !== 'string' || typeof decoded.message_id !== 'string') return null;
    if (typeof decoded.sender_cid !== 'bigint' || typeof decoded.timestamp !== 'number') return null;
    if (read.upto !== null && typeof read.upto !== 'string') return null;
    return { group_id: decoded.group_id, message_id: decoded.message_id, sender_cid: decoded.sender_cid, timestamp: decoded.timestamp, read: { upto: read.upto } };
  } catch {
    return null;
  }
}
