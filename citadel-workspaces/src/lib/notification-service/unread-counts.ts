import { NotificationType, type Notification, type UnreadCountChange } from './types';

/**
 * Unread counts, per session.
 *
 * These feed the OrphanSessionsNavbar's per-session badges, which is why they
 * are worth their own module: the badge a user sees for a workspace they are
 * NOT looking at is the only signal that something happened there, and it was
 * being cleared by a bell opened somewhere else entirely.
 *
 * Notifications with no `recipient_cid` are not session-scoped and are counted
 * against no session — they are shown in every panel, and attributing them to
 * one would make its badge wrong for every other.
 */
export function unreadCountFor(notifications: Iterable<Notification>, cid: string): number {
  let count: number = 0;
  for (const notification of notifications) {
    if (!notification.read && notification.recipient_cid === cid) count += 1;
  }
  return count;
}

export function unreadCountsByCid(notifications: Iterable<Notification>): Map<string, number> {
  const counts: Map<string, number> = new Map<string, number>();
  for (const notification of notifications) {
    if (!notification.read && notification.recipient_cid) {
      counts.set(notification.recipient_cid, (counts.get(notification.recipient_cid) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The number on the notification bell: every unread notification the session's panel holds. The
 * bell and the tab title both read it from here, so the two can never show different numbers.
 */
export function bellUnreadCount(notifications: Iterable<Notification>): number {
  let count: number = 0;
  for (const notification of notifications) {
    if (!notification.read) count += 1;
  }
  return count;
}

/** What 'unread-count-changed' carries: the unread notifications, counted by type and by session. */
export function unreadCountChange(notifications: readonly Notification[]): UnreadCountChange {
  const unread: Notification[] = notifications.filter((n: Notification): boolean => !n.read);
  const ofType = (type: NotificationType): number => unread.filter((n: Notification): boolean => n.type === type).length;
  return {
    total: unread.length,
    messages: ofType(NotificationType.MESSAGE),
    peerRegistrations: ofType(NotificationType.PEER_REGISTRATION),
    system: ofType(NotificationType.SYSTEM),
    byCid: unreadCountsByCid(unread),
  };
}
