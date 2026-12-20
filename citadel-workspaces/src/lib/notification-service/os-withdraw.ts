import type { Notification } from './types';
import { osTagOf } from './os-tag';

/**
 * Taking a notice down from the system's surface once it is read, as a port of the notification
 * service: the same read that takes it off the bell takes it off the lock screen. Production's
 * loads with the delivery's chunk (browser-notification.ts), off the landing page's critical path.
 */
export type OsWithdrawal = (tag: string) => Promise<void>;

export const lazyOsWithdrawal: OsWithdrawal = (tag: string): Promise<void> =>
  import('./browser-notification').then(({ closeBrowserNotifications }) => closeBrowserNotifications(tag));

/** What is unread on the system's surface now (id to tag), and the tags of what was and no longer is. */
export function readSince(before: ReadonlyMap<string, string>, shown: readonly Notification[]): { unread: Map<string, string>; read: string[] } {
  const unread: Map<string, string> = new Map(
    shown.filter((n: Notification): boolean => !n.read && n.osReach !== 'never').map((n: Notification): [string, string] => [n.id, osTagOf(n)]),
  );
  const read: string[] = [...before].filter(([id]: [string, string]): boolean => !unread.has(id)).map(([, tag]: [string, string]): string => tag);
  return { unread, read };
}
