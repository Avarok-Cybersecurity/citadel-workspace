import type { Notification } from './types';

/**
 * The tag a notice is shown under on the system's surface, so the one shown can be found again
 * and taken down: one the agent knows by an id of its own (a reminder it fired) is shown under
 * that id, every other under the notice's.
 */
export function osTagOf(notification: Pick<Notification, 'id' | 'data'>): string {
  return typeof notification.data?.osTag === 'string' ? notification.data.osTag : notification.id;
}
