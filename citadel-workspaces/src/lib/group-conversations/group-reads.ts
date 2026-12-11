/**
 * How far each member has read a peer group: received, held, and our own sent.
 *
 * A peer group has no server that keeps read positions, so each member tells the others over the
 * group's own encrypted wire (group-read-codec). Positions are held in memory per tab, keyed by the
 * reader's username, and only for people who are members of the group now: a position from anyone
 * else is dropped. The server does not echo a body to its sender, so our own position is recorded
 * here when we send it, which is what lets the pacing skip a position already sent.
 *
 * Never a notice: a read position emits no `group:message-received`, so it moves no unread count,
 * no bell and no push.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { debugLog } from '@/lib/debug-config';
import type { GroupMember } from '@/types/group';
import { createChannelSignals, type ChannelSignals } from './channel-signals';
import { encodeGroupRead } from './group-read-codec';
import type { GroupReadEvent } from './peer-group-read-inbound';

/** The peer groups' read positions; the typing half of ChannelSignals is unused here. */
export const peerGroupReads: ChannelSignals = createChannelSignals();

/** Files a received position under its reader's username, or drops it when they are not a member now. */
export function applyGroupRead(signals: ChannelSignals, members: readonly GroupMember[], event: GroupReadEvent): void {
  const reader: GroupMember | undefined = members.find((m: GroupMember): boolean => m.cid === event.readerCid);
  if (reader === undefined) return;
  if (event.upto === null) signals.withdrawCursor(event.groupId, reader.username);
  else signals.moveCursor(event.groupId, { member: reader.username, upto_message_id: event.upto });
}

/** `membersOf` is the group store's roster, passed in because the store binds this (no import cycle). */
export function bindGroupReads(membersOf: (groupId: string) => readonly GroupMember[]): () => void {
  const onReceived = (event: GroupReadEvent): void => applyGroupRead(peerGroupReads, membersOf(event.groupId), event);
  eventEmitter.on('group:read-received', onReceived);
  return (): void => { eventEmitter.off('group:read-received', onReceived); };
}

/** Tells the group's members how far we have read, or withdraws it (`upto` null); records it here once sent. */
export async function sendGroupRead(groupId: string, selfUsername: string, upto: string | null): Promise<void> {
  // Lazily, as group-reactions does: group-requests reaches the socket stack.
  const { sendPeerGroupBody } = await import('./group-requests');
  await sendPeerGroupBody(groupId, (sender_cid: bigint, envelopeId: string): Uint8Array => encodeGroupRead({
    group_id: groupId, message_id: envelopeId, sender_cid, timestamp: Date.now(), read: { upto },
  }));
  debugLog('GroupReads', `sent a read position in ${groupId}`);
  if (upto === null) peerGroupReads.withdrawCursor(groupId, selfUsername);
  else peerGroupReads.moveCursor(groupId, { member: selfUsername, upto_message_id: upto });
}
