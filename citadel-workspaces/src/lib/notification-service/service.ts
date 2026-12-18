/** Notification Service: every notification in the application, and the one path to the OS. */
import { eventEmitter } from '../event-emitter';
import { notifyEach } from '@/lib/notify-listeners';
import { thisWindowInFront } from './in-front';
import { osDecision, type OsDecision } from './os-decision';
import { heldForTheOs, readOsPermission } from './os-permission';
import { v4 as uuidv4 } from 'uuid';
import { debugLog, errorLog } from '@/lib/debug-config';
import type { Notification, NotificationHandler } from './types';
import { NotificationType, NotificationPriority, notificationBelongsTo } from './types';
import { belongingTo, everything, messagesFrom, messagesInGroup, type ReadPredicate } from './read-state';
import { unreadCountChange, unreadCountFor, unreadCountsByCid } from './unread-counts';
import { derivedReads, noticeReadSources, onNoticeReadsChanged, withDerivedReads } from './notice-reads';
import { lazyOsWithdrawal, readSince, type OsWithdrawal } from './os-withdraw';
import { peerRegistrationNotification, withRosterName } from './peer-registration-notification';
import { memberDisplayName } from '@/lib/member-names';
import { lazyOsDelivery, type OsDelivery } from './os-delivery';

export class NotificationService {
  private static instance: NotificationService;
  private notifications: Map<string, Notification> = new Map();
  private notificationHandlers: Set<NotificationHandler> = new Set();
  private unlisten: (() => void) | null = null;
  /** What was unread at the last count, by OS tag: what a read must take off the system's surface. */
  private unreadOnOs: Map<string, string> = new Map();

  private constructor(private readonly deliverToOs: OsDelivery, private readonly withdrawFromOs: OsWithdrawal) {
    const offAdd: () => void = eventEmitter.on<Notification>('notification', (n) => this.addNotification(n));
    const offNames: () => void = eventEmitter.on('member-names:recorded', () => this.renameRequestsFromRoster());
    // A message read anywhere the sources hear of it is a change in what every surface counts.
    const offReads: () => void = onNoticeReadsChanged(() => this.notifyUnreadChange());
    this.unlisten = (): void => { offAdd(); offNames(); offReads(); };
    debugLog('NotificationService', 'NotificationService event listeners set up');
  }

  public static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService(lazyOsDelivery, lazyOsWithdrawal);
    }
    return NotificationService.instance;
  }

  public addNotification(notification: Omit<Notification, 'id' | 'timestamp' | 'read'>): Notification {
    const fullNotification: Notification = {
      ...notification, id: uuidv4(), timestamp: Date.now(), read: false
    };
    this.notifications.set(fullNotification.id, fullNotification);
    this.notifyHandlers(fullNotification);
    this.notifyUnreadChange();

    // Front and permission are read NOW, as it arrives (os-decision.ts); the delivery loads with the
    // first one, off the landing page's critical path. One held for permission lights the bell's control.
    const decision: OsDecision = osDecision(fullNotification.osReach, thisWindowInFront(), readOsPermission());
    if (decision === 'show') {
      void this.deliverToOs(fullNotification)
        .catch((error: unknown): void => { errorLog('NotificationService', 'could not reach the OS notification surface', error); });
    } else if (decision !== 'skip') heldForTheOs.set(true);

    return fullNotification;
  }

  public addMessageNotification(
    title: string, content: string, senderId: string,
    messageId: string, recipient_cid?: string, data?: Record<string, unknown>
  ): Notification {
    return this.addNotification({
      type: NotificationType.MESSAGE, title, content, senderId,
      sourceId: messageId, recipient_cid, priority: NotificationPriority.NORMAL, data, osReach: 'when-away',
    });
  }

  public addPeerRegistrationNotification(
    peerUsername: string, peerCid: string, requestId: string,
    onAccept: () => void, onDecline: () => void, onCardClick: () => void,
    recipient_cid?: string
  ): Notification {
    return this.addNotification(
      peerRegistrationNotification({
        peerUsername, peerCid, requestId, onAccept, onDecline, onCardClick, recipient_cid,
      }),
    );
  }

  private renameRequestsFromRoster(): void {
    for (const n of this.notifications.values()) {
      const renamed: Notification | null = withRosterName(n, memberDisplayName);
      if (renamed) { this.notifications.set(renamed.id, renamed); this.notifyHandlers(renamed); }
    }
  }

  public addSystemNotification(
    title: string, content: string,
    priority: NotificationPriority = NotificationPriority.NORMAL,
    recipient_cid?: string
  ): Notification {
    return this.addNotification({
      type: NotificationType.SYSTEM, title, content, priority, recipient_cid, osReach: 'when-away',
    });
  }

  /** The read state each notice's item gives it (notice-reads.ts); a notice in here has no flag of its own. */
  private reads(): Map<string, boolean> {
    return derivedReads([...this.notifications.values()], noticeReadSources());
  }

  /** Reads a notice that is its own record. One about a message is read when the message is. */
  public markAsRead(notificationId: string): void {
    const notification: Notification | undefined = this.notifications.get(notificationId);
    if (notification && !notification.read && !this.reads().has(notificationId)) {
      notification.read = true;
      this.notifications.set(notificationId, notification);
      this.notifyHandlers(notification);
      this.notifyUnreadChange();
    }
  }

  /**
   * Mark every notification read, across every session.
   *
   * Almost never what a caller wants. The panel is per-session, so use
   * `markAllAsReadForCid`; this exists for a genuine sign-out-everything sweep.
   */
  public markAllAsRead(): void {
    this.markRead(everything);
  }

  /**
   * Mark read only what the given session can see, and only notices that are their own record: a
   * message's notice is read when the message is (notice-reads.ts). A service-wide sweep here once
   * cleared every OTHER session's navbar badge. `notificationBelongsTo` is the panel's own filter,
   * so "what was shown" and "what was marked read" cannot disagree.
   */
  public markAllAsReadForCid(cid: string | null): void {
    this.markRead(belongingTo(cid));
  }

  private markRead(
    shouldMark: ReadPredicate,
    // The by-sender sweep never notified the per-notification handlers and the
    // panel sweeps always did. Preserved rather than unified, because changing
    // it would re-render every subscriber on every read receipt.
    { notifyHandlers = true }: { notifyHandlers?: boolean } = {},
  ): void {
    // Re-deliver only what this sweep actually changed. The store is
    // insert-only in normal operation (`cleanup()` has no callers), so
    // notifying every stored notification per sweep re-delivered the entire
    // ever-growing history to every handler each time a bell was opened.
    const changed: Notification[] = [];
    const derived: Map<string, boolean> = this.reads();
    for (const [id, notification] of this.notifications.entries()) {
      if (!notification.read && !derived.has(id) && shouldMark(notification)) {
        notification.read = true;
        this.notifications.set(id, notification);
        changed.push(notification);
      }
    }
    if (notifyHandlers) {
      for (const notification of changed) { this.notifyHandlers(notification); }
    }
    if (changed.length > 0) { this.notifyUnreadChange(); }
  }

  public markMessageNotificationsAsReadBySender(senderId: string): void {
    this.markRead(messagesFrom(senderId), { notifyHandlers: false });
  }
  /** A channel's messages are on screen: its bell entries are read. */
  public markGroupNotificationsAsRead(groupId: string): void { this.markRead(messagesInGroup(groupId)); }

  public removeNotification(notificationId: string): void {
    const notification: Notification | undefined = this.notifications.get(notificationId);
    if (notification) {
      const wasUnread: boolean = !notification.read;
      this.notifications.delete(notificationId);
      this.notifyRemovedHandler(notification);
      if (wasUnread) { this.notifyUnreadChange(); }
    }
  }

  /** Every notice, newest first, read as its item is: the one view every surface counts from. */
  public getNotifications(): Notification[] {
    const stored: Notification[] = Array.from(this.notifications.values()).sort((a, b) => b.timestamp - a.timestamp);
    return withDerivedReads(stored, this.reads());
  }

  public getNotificationsByType(type: NotificationType): Notification[] {
    return this.getNotifications().filter(n => n.type === type);
  }

  /**
   * The notifications that belong to `cid`, plus those belonging to no session (undefined
   * `recipient_cid`). A message notice carries a plaintext preview and the sender's name, so a tab
   * that switched accounts must not show the previous account's; the panel once ignored this.
   */
  public getNotificationsForCid(cid: string | null): Notification[] {
    return this.getNotifications().filter((n) => notificationBelongsTo(n, cid));
  }

  public getUnreadCountByCid(cid: string): number {
    return unreadCountFor(this.getNotifications(), cid);
  }

  public getUnreadCountsByCid(): Map<string, number> {
    return unreadCountsByCid(this.getNotifications());
  }

  public notifyUnreadChange(): void {
    const shown: Notification[] = this.getNotifications();
    this.withdrawRead(shown);
    eventEmitter.emit('unread-count-changed', unreadCountChange(shown));
  }

  /** Takes off the system's surface each notice that was unread and is now read or gone. */
  private withdrawRead(shown: readonly Notification[]): void {
    const { unread, read } = readSince(this.unreadOnOs, shown);
    this.unreadOnOs = unread;
    for (const tag of read) {
      void this.withdrawFromOs(tag).catch((error: unknown): void => { errorLog('NotificationService', 'could not take a read notice off the OS surface', error); });
    }
  }

  public registerNotificationHandler(handler: NotificationHandler): () => void {
    this.notificationHandlers.add(handler);
    return () => { this.notificationHandlers.delete(handler); };
  }

  private notifyHandlers(notification: Notification): void {
    notifyEach(this.notificationHandlers, 'notification', notification);
  }

  private notifyRemovedHandler(notification: Notification): void {
    notifyEach(this.notificationHandlers, 'notification-removed', {
      ...notification,
      id: `removed:${notification.id}`,
    });
  }

  public cleanup(): void {
    if (this.unlisten) { this.unlisten(); this.unlisten = null; }
    this.notificationHandlers.clear();
  }
}

export const notificationService: NotificationService = NotificationService.getInstance();
if (typeof window !== 'undefined' && import.meta.env.DEV) {
  window.notificationService = notificationService;
}
