/**
 * What an invitation is to: the group's name and who is in it.
 *
 * The SDK's invitation carries a group key and an inviter, nothing else, so the card could only
 * say "a group". The inviter's app knows both, and tells each person it invites in a P2P command
 * of its own: end to end encrypted between the two, through no server that can read it. An older
 * app on either side changes nothing: none is sent, or it is ignored, and the card says "a group".
 *
 * Only the inviter is believed, about their own invitation. The two travel separately, so details
 * that come first wait for their invitation.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { debugLog } from '@/lib/debug-config';
import type { GroupConversation, GroupMember } from '@/types/group';
import { GROUP_INVITE_DETAILS_EVENT, MAX_INVITE_MEMBERS, MAX_INVITE_NAME, type GroupInviteDetails, type GroupInviteDetailsEvent } from '@/types/group-invite-details';
import { P2PCommandType } from '@/types/p2p-commands';
import { describeInvite, getPendingInvites, subscribeToInvites, type PendingInvite } from './group-invites';

const MAX_WAITING: number = 20;
/** Details whose invitation has not come yet, by `<who sent them>/<group>`, oldest first: only the inviter's are ever found. */
const waiting: Map<string, GroupInviteDetails> = new Map<string, GroupInviteDetails>();
const keyOf = (inviter: string, groupId: string): string => `${inviter}/${groupId}`;

/** What to tell someone being invited to `group`. */
export function detailsOf(group: Pick<GroupConversation, 'id' | 'name' | 'members'>): GroupInviteDetails {
  return {
    group_id: group.id,
    name: group.name.slice(0, MAX_INVITE_NAME),
    members: group.members.slice(0, MAX_INVITE_MEMBERS).map((m: GroupMember) => ({ cid: m.cid, username: m.username })),
  };
}

/** Tells each invitee. The invitation itself has gone; without this it names no group, so a failure is only logged. */
export function describeToInvitees(group: GroupConversation, invitees: readonly bigint[]): void {
  const payload: GroupInviteDetails = detailsOf(group);
  void import('@/lib/p2p').then(async ({ p2pMessengerManager }): Promise<void> => {
    for (const peer of invitees) {
      await p2pMessengerManager.sendP2PCommand(peer, { type: P2PCommandType.GroupInviteDetails, payload })
        .catch((error: unknown): void => debugLog('GroupInvites', `Could not tell ${peer.toString()} what the group is`, error));
    }
  }).catch((error: unknown): void => debugLog('GroupInvites', 'The messenger could not be loaded', error));
}

function apply(invite: PendingInvite): void {
  const key: string = keyOf(invite.inviterId, invite.groupId);
  const details: GroupInviteDetails | undefined = waiting.get(key);
  if (!details) return;
  waiting.delete(key);
  describeInvite(invite.groupId, { name: details.name, members: [...details.members] });
}

function applyWaiting(): void {
  for (const invite of getPendingInvites()) apply(invite);
}

export function bindInviteDetails(): void {
  eventEmitter.on<GroupInviteDetailsEvent>(GROUP_INVITE_DETAILS_EVENT, ({ peerCid, payload }: GroupInviteDetailsEvent): void => {
    waiting.set(keyOf(peerCid.toString(), payload.group_id), payload);
    for (const oldest of waiting.keys()) {
      if (waiting.size <= MAX_WAITING) break;
      waiting.delete(oldest);
    }
    applyWaiting();
  });
  subscribeToInvites(applyWaiting);
}
