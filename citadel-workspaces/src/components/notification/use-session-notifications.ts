/**
 * This tab's session and the notifications that belong to it: the one source behind the bell's
 * panel and badge, and the tab title's count.
 */
import { useEffect, useState } from 'react';
import NotificationService, { type Notification } from '@/lib/notification-service';
import { connectionManager } from '@/lib/connection';
import { eventEmitter } from '@/lib/event-emitter';

const SESSION_POLL_MS: number = 2000;

/**
 * This tab's session CID, as a string, or null with none. Polled: connection identity settles
 * asynchronously during login, and a list scoped to a CID we do not have yet would be empty
 * rather than wrong.
 */
export function useSessionCid(): string | null {
  const [sessionCid, setSessionCid] = useState<string | null>(null);
  useEffect(() => {
    const read = (): void => setSessionCid(connectionManager.getConnectionInfo()?.cid?.toString() ?? null);
    read();
    const timer: number = window.setInterval(read, SESSION_POLL_MS);
    return (): void => window.clearInterval(timer);
  }, []);
  return sessionCid;
}

/**
 * The notifications `sessionCid` may see (notificationBelongsTo), re-read from the service on every
 * change. Scoped to THIS session: message notifications carry a plaintext preview and the sender's
 * name, so a tab that switched accounts must not show the previous account's.
 *
 * Re-read rather than patched, and on the unread-count event as well as the per-notification
 * handlers: the by-sender read sweep notifies only the former, and two copies patched from the
 * handlers alone would drift apart from the service and from each other.
 */
export function useSessionNotifications(sessionCid: string | null): Notification[] {
  const service: NotificationService = NotificationService.getInstance();
  const [notifications, setNotifications] = useState<Notification[]>(() => service.getNotificationsForCid(sessionCid));
  useEffect(() => {
    const read = (): void => setNotifications(service.getNotificationsForCid(sessionCid));
    read();
    const unregister: () => void = service.registerNotificationHandler(read);
    const off: () => void = eventEmitter.on('unread-count-changed', read);
    return (): void => {
      unregister();
      off();
    };
  }, [service, sessionCid]);
  return notifications;
}

