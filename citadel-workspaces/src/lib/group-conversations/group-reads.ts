/**
 * How far each member has read a peer group: received, held, and our own sent.
 *
 * A peer group has no server that keeps read positions, so each member tells the others over the
 * group's own encrypted wire (group-read-codec). Positions are held in memory per tab, keyed by the
 * reader's username, and only for people who are members of the group now: a position from anyone
 * else is dropped. The server does not echo a body to its sender, so our own position is recorded
 * here when we send it, which is what lets the pacing skip a position already sent.
 *
 * Kept per account across a reload (group-read-store), and forgotten when the group goes away for
 * this account: ended, removed from, or left.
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
import { currentAccount, forgetGroupReads, keepGroupReads, loadGroupReads, type KeptRead } from './group-read-store';

/** The peer groups' read positions; the typing half of ChannelSignals is unused here. */
export const peerGroupReads: ChannelSignals = createChannelSignals();

/** Files a received position under its reader's username, or drops it when they are not a member now. */
export function applyGroupRead(signals: ChannelSignals, members: readonly GroupMember[], event: GroupReadEvent): void {
  const reader: GroupMember | undefined = members.find((m: GroupMember): boolean => m.cid === event.readerCid);
  if (reader === undefined) return;
  if (event.upto === null) signals.withdrawCursor(event.groupId, reader.username);
  else signals.moveCursor(event.groupId, { member: reader.username, upto_message_id: event.upto });
}

function keep(groupId: string): void {
  const _kept: Promise<void> = keepGroupReads(groupId, [...peerGroupReads.cursors(groupId)]);
}

function forget(groupId: string): void {
  peerGroupReads.replaceCursors(groupId, []);
  const _forgotten: Promise<void> = forgetGroupReads(groupId);
}

/**
 * Puts the kept positions back under the ones already held: a position that arrived while the
 * read was in flight is newer than anything on disk. Not filtered by the roster, which may not be
 * loaded yet after a reload: the faces are drawn for current members only (seen-by-placement).
 */
export async function restoreGroupReads(groupId: string): Promise<void> {
  const kept: KeptRead[] = await loadGroupReads(groupId);
  const live: ReadonlyMap<string, string> = peerGroupReads.cursors(groupId);
  const merged: Map<string, string> = new Map(kept.filter(([member]: KeptRead): boolean => !live.has(member)));
  for (const [member, upto] of live) merged.set(member, upto);
  peerGroupReads.replaceCursors(groupId, [...merged].map(([member, upto]: [string, string]) => ({ member, upto_message_id: upto })));
}

/** `membersOf` is the group store's roster, passed in because the store binds this (no import cycle). */
export function bindGroupReads(membersOf: (groupId: string) => readonly GroupMember[]): () => void {
  const onReceived = (event: GroupReadEvent): void => {
    applyGroupRead(peerGroupReads, membersOf(event.groupId), event);
    keep(event.groupId);
  };
  const onEnded = ({ groupId }: { groupId: string }): void => forget(groupId);
  const onLeft = ({ groupId, memberCid }: { groupId: string; memberCid: bigint }): void => {
    if (memberCid === currentAccount()) forget(groupId);
  };
  eventEmitter.on('group:read-received', onReceived);
  eventEmitter.on('group:deleted', onEnded);
  eventEmitter.on('group:member-left', onLeft);
  return (): void => {
    eventEmitter.off('group:read-received', onReceived);
    eventEmitter.off('group:deleted', onEnded);
    eventEmitter.off('group:member-left', onLeft);
  };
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
  keep(groupId);
}
