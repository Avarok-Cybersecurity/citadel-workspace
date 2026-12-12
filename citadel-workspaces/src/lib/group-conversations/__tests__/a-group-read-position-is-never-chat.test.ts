/**
 * How far a member has read a peer group rides the same GroupMessage transport as chat, so it must
 * never be read as chat, a control, a reaction or a file -- by this build or one that predates it --
 * and it names the reader by the protocol's `peer_cid`, never by what the envelope claims.
 */
import { describe, it, expect } from 'vitest';
import { decode as cborDecode } from 'cbor-x';
import { encodeGroupRead, decodeGroupRead, type PeerGroupRead } from '../group-read-codec';
import { decodeGroupMessage } from '../group-message-codec';
import { decodeGroupControl } from '../group-control-codec';
import { decodeGroupReaction } from '../group-reaction-codec';
import { decodeGroupFileShare } from '../group-file-codec';
import { toGroupEvents, type GroupEvent } from '../group-events';

const OWNER: bigint = 11n;
const MEMBER: bigint = 22n;
const SELF: bigint = 33n;

const envelope = (upto: string | null): PeerGroupRead => ({ group_id: `${OWNER}:5`, message_id: 'r1', sender_cid: 99n, timestamp: 1, read: { upto } });
const notification = (from: bigint, bytes: Uint8Array): Record<string, unknown> => ({
  GroupMessageNotification: { cid: SELF, peer_cid: from, message: bytes, group_key: { cid: OWNER, mgid: 5n }, request_id: null },
});
const events = (n: Record<string, unknown>): GroupEvent[] => toGroupEvents(n, SELF, 'bob', () => 'someone');

describe('a read position on the group wire', () => {
  it('has no content, control, reaction or file, so every older decoder rejects it', () => {
    const bytes: Uint8Array = encodeGroupRead(envelope('m1'));
    const raw: Record<string, unknown> = cborDecode(bytes) as Record<string, unknown>;
    for (const key of ['content', 'control', 'reaction', 'file_share']) expect(key in raw).toBe(false);
    expect(decodeGroupMessage(bytes)).toBeNull();
    expect(decodeGroupControl(bytes)).toBeNull();
    expect(decodeGroupReaction(bytes)).toBeNull();
    expect(decodeGroupFileShare(bytes)).toBeNull();
  });

  it('round-trips a position and a withdrawal', () => {
    expect(decodeGroupRead(encodeGroupRead(envelope('m1')))).toEqual(envelope('m1'));
    expect(decodeGroupRead(encodeGroupRead(envelope(null)))).toEqual(envelope(null));
  });

  it('becomes a read event naming the protocol sender, never a chat message', () => {
    const out: GroupEvent[] = events(notification(MEMBER, encodeGroupRead(envelope('m7'))));
    expect(out).toEqual([{ name: 'group:read-received', payload: { groupId: `${OWNER}:5`, readerCid: MEMBER, upto: 'm7' } }]);
  });

  it('is not a read position when it is chat', () => {
    expect(decodeGroupRead(new Uint8Array([0xa1, 0x61, 0x61, 0x01]))).toBeNull();
  });
});
