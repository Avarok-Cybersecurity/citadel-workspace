/**
 * Each pending invitation's entry in the bell, and the notification it raises on the device when
 * the window is not in front. The entry lasts exactly as long as the invitation, and its buttons
 * are the card's (components/group-invites/InviteAnswerButtons.tsx).
 *
 * Only an invitation that has just arrived interrupts. One restored after a reload is listed
 * again quietly: the person was told when it came.
 */
import { inviteTarget } from '@/hooks/use-group-state-invite';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { NotificationPriority, NotificationType, notificationService, type Notification } from '@/lib/notification-service';
import { removeNotificationsBySource } from '@/lib/notification-service/remove-by-source';
import type { OsReach } from '@/lib/notification-service/types';
import { getPendingInvites, subscribeToInvites, type PendingInvite } from './group-invites';

/** The group ids listed in the bell, and the name each was listed under. */
const listed: Map<string, string> = new Map<string, string>();
const sourceOf = (groupId: string): string => `group-invite:${groupId}`;

function list(invite: PendingInvite, osReach: OsReach): void {
  listed.set(invite.groupId, invite.groupName);
  notificationService.addNotification({
    type: NotificationType.GROUP_INVITE,
    title: `${invite.inviterUsername} invited you to ${inviteTarget(invite)}`,
    content: 'Join to read and write in it, or decline.',
    senderName: invite.inviterUsername,
    sourceId: sourceOf(invite.groupId),
    recipient_cid: instanceManager.cid?.toString(),
    priority: NotificationPriority.HIGH,
    osReach,
    data: { groupId: invite.groupId },
  });
}

/** A new invitation, before it is recorded: the one moment it may interrupt. */
export function inviteArrived(invite: PendingInvite): void {
  if (!listed.has(invite.groupId)) list(invite, 'when-away');
}

function wasRead(groupId: string): boolean {
  return notificationService.getNotifications().some((n: Notification) => n.sourceId === sourceOf(groupId) && n.read);
}

function follow(): void {
  const pending: Map<string, PendingInvite> = new Map(getPendingInvites().map((i): [string, PendingInvite] => [i.groupId, i]));
  for (const groupId of [...listed.keys()]) {
    if (pending.has(groupId)) continue;
    listed.delete(groupId);
    removeNotificationsBySource(sourceOf(groupId));
  }
  for (const invite of pending.values()) {
    const name: string | undefined = listed.get(invite.groupId);
    if (name === invite.groupName) continue;
    // Restored, or its name has come: listed (again), as read as it was.
    const read: boolean = name !== undefined && wasRead(invite.groupId);
    removeNotificationsBySource(sourceOf(invite.groupId));
    list(invite, 'never');
    if (read) for (const n of notificationService.getNotifications()) if (n.sourceId === sourceOf(invite.groupId)) notificationService.markAsRead(n.id);
  }
}

let following: boolean = false;
export function bindInviteNotices(): void {
  if (following) return;
  following = true;
  subscribeToInvites(follow);
  follow();
}
