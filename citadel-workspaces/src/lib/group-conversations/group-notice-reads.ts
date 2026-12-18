/**
 * A peer group's notices are read as its messages are.
 *
 * The group store's `unreadCount` is the group's read state: the sidebar badge shows it, and
 * reading the group (mark-group-read) sets it to zero. A peer group keeps no read state per
 * message, so the count says how many of the newest are unread: of a group's notices, the newest
 * `unreadCount` are unread and the rest are read. A group the store no longer holds (left,
 * deleted) has nothing left to read.
 *
 * A node channel's id is not a peer group's (isValidGroupId), and its notices are not held here.
 */
import { NotificationType, type Notification } from '@/lib/notification-service/types';
import type { NoticeReadSource } from '@/lib/notification-service/notice-reads';
import type { GroupConversation } from '@/types/group';
import { isValidGroupId } from './group-key';

export interface GroupNoticeDeps {
  group(groupId: string): GroupConversation | undefined;
  /** False until the persisted groups are restored: before then a missing group says nothing. */
  hydrated(): boolean;
  subscribe(onChange: () => void): () => void;
}

function groupOf(notice: Notification): string | null {
  const id: unknown = notice.data?.groupId;
  return notice.type === NotificationType.MESSAGE && typeof id === 'string' && isValidGroupId(id) ? id : null;
}

export function groupNoticeReads(deps: GroupNoticeDeps): NoticeReadSource {
  return {
    readStates: (notices: readonly Notification[]): ReadonlyMap<string, boolean> => {
      const reads: Map<string, boolean> = new Map<string, boolean>();
      if (!deps.hydrated()) return reads;
      const byGroup: Map<string, Notification[]> = new Map<string, Notification[]>();
      for (const notice of notices) {
        const id: string | null = groupOf(notice);
        if (id !== null) byGroup.set(id, [...(byGroup.get(id) ?? []), notice]);
      }
      for (const [id, held] of byGroup) {
        const unread: number = deps.group(id)?.unreadCount ?? 0;
        const newestFirst: Notification[] = [...held].sort((a: Notification, b: Notification): number => b.timestamp - a.timestamp);
        newestFirst.forEach((notice: Notification, rank: number): void => { reads.set(notice.id, rank >= unread); });
      }
      return reads;
    },
    subscribe: deps.subscribe,
  };
}
