/**
 * An arriving invitation becomes a question, not a membership.
 *
 * It is recorded (group-invites), and from there shown on a card above the page
 * (components/group-invites), in the sidebar and in the bell (invite-notice.ts).
 *
 * An invitation for a group already in the list is ignored -- the person is a member, and a
 * second row asking them to join would be a question with no meaningful answer. A group that ends
 * while its invitation is pending takes the invitation with it, and the person is told.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { toast } from '@/hooks/use-toast';
import { debugLog } from '@/lib/debug-config';
import { inviteTarget } from '@/hooks/use-group-state-invite';
import { addPendingInvite, getPendingInvites, isInviteOver, settleInvite, type PendingInvite } from './group-invites';
import { bindInviteDetails } from './invite-details';
import { bindInviteNotices, inviteArrived } from './invite-notice';

export const pendingInvite = (groupId: string): PendingInvite | undefined => getPendingInvites().find((invite) => invite.groupId === groupId);

/** The group an invitation was for is gone: it goes, and the person is told why. */
export function withdrawInvite(groupId: string): void {
  const invite: PendingInvite | undefined = pendingInvite(groupId);
  if (!invite) return;
  settleInvite(groupId);
  toast({ title: 'Invitation no longer available', description: `${invite.inviterUsername} invited you to ${inviteTarget(invite)}, which has since ended.` });
}

export function bindGroupInvites(isMemberOf: (groupId: string) => boolean): void {
  bindInviteNotices();
  bindInviteDetails();

  eventEmitter.on('group:invite-received', ({ listed, ...data }: PendingInvite & { listed?: boolean }) => {
    debugLog('GroupStore', 'Invite received:', data);
    // Same rule buildGroupFromInvite applies: an invitation from nobody is malformed.
    if (!data.groupId || !data.inviterUsername || isMemberOf(data.groupId)) return;
    // The agent's list at start-up can hold one that ended here; a live invitation is a new question.
    if (listed === true && isInviteOver(data.groupId)) return;
    if (pendingInvite(data.groupId)) return;
    inviteArrived(data);
    addPendingInvite(data);
  });

  // Joined by another road: answered in another window, or confirmed after the wait here ran out.
  eventEmitter.on('group:joined-list-received', (data: { groupIds: string[] }) => {
    for (const id of data.groupIds) settleInvite(id);
  });
}
