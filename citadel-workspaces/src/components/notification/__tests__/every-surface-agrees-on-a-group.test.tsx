/**
 * A peer group's notices follow the group store's count, the number its sidebar row shows; a node
 * channel's notice, which no store holds, is read by the conversation's own read (the chat pane's
 * history port), not by a layout change and not by the bell. The group bindings are the app's own.
 *
 * Controls (each fails a case here, run by hand and reverted):
 *  - group-notifications not registering the group source: "read the group" fails, bell at 1;
 *  - read-mark-history's markRead not clearing notices: "a node channel" fails, bell at 1.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { connectionManager } from '@/lib/connection';
import type { CurrentConnectionInfo } from '@/lib/connection/types';
import { eventEmitter } from '@/lib/event-emitter';
import { getGroups, groupName, restorePersistedGroups, startGroupEventBindings, updateGroups } from '@/lib/group-conversations/group-store';
import { startGroupNotificationBindings } from '@/lib/group-conversations/group-notifications';
import { markGroupRead } from '@/lib/group-conversations/mark-group-read';
import { withReadMark } from '@/lib/chat/read-marks/read-mark-history';
import { readMarkStore } from '@/lib/chat/read-marks/read-mark-store';
import { notificationService } from '@/lib/notification-service';
import type { HistoryPort } from '@/lib/chat/transport/chat-transport';
import type { GroupConversation } from '@/types/group';
import { allShow, clearNotices, renderSurfaces, surfaces } from './unread-world';

const OWN: bigint = 4242n;
let next: number = 0;

/** A peer group id the store has never seen: `<owner cid>:<message group id>`. */
function freshGroup(): string { next += 1; return `9${next}:${next}`; }

function groupMessage(groupId: string, id: string): void {
  eventEmitter.emit('group:message-received', { groupId, messageId: id, senderId: '31', senderName: 'carol', content: `text of ${id}` });
}

const unreadIn = (groupId: string): number => getGroups().find((g: GroupConversation): boolean => g.id === groupId)?.unreadCount ?? 0;

beforeAll(async () => {
  startGroupEventBindings(() => 'me');
  startGroupNotificationBindings(() => 'me', groupName);
  // jsdom has no IndexedDB: the restore fails, and is finished, as on a profile that refuses storage.
  await restorePersistedGroups().catch((): void => {});
});

beforeEach(() => {
  vi.spyOn(connectionManager, 'getConnectionInfo').mockImplementation((): CurrentConnectionInfo => ({ cid: OWN }));
});

afterEach(() => {
  clearNotices();
  vi.restoreAllMocks();
});

describe('a peer group, on every surface', () => {
  it('a new message shows 1 everywhere, as the sidebar row does', () => {
    const group: string = freshGroup();
    renderSurfaces();
    act(() => groupMessage(group, 'g1'));
    // No session in this tab's instance manager, so the notice is no session's: on the bell, not a navbar chip.
    expect(surfaces(OWN)).toEqual({ ...allShow(1), navbar: 0 });
    expect(unreadIn(group)).toBe(1);
  });

  it('read the group: its count goes to 0 and so does every surface, without opening the bell', () => {
    const group: string = freshGroup();
    renderSurfaces();
    act(() => { groupMessage(group, 'g1'); groupMessage(group, 'g2'); });
    expect(surfaces(OWN).bell).toBe(2);
    act(() => updateGroups((prev: GroupConversation[]) => markGroupRead(prev, group)));
    expect(surfaces(OWN)).toEqual(allShow(0));
  });

  it('left or deleted: nothing is left to read', () => {
    const group: string = freshGroup();
    renderSurfaces();
    act(() => groupMessage(group, 'g1'));
    act(() => eventEmitter.emit('group:deleted', { groupId: group }));
    expect(surfaces(OWN)).toEqual(allShow(0));
  });

  it("opening the bell (the panel's read of what it showed) leaves a group notice to its group", () => {
    const group: string = freshGroup();
    renderSurfaces();
    act(() => groupMessage(group, 'g1'));
    act(() => notificationService.markAllAsReadForCid(OWN.toString()));
    expect(surfaces(OWN).bell).toBe(1);
  });
});

describe('a node channel', () => {
  it("is read by the conversation's read, not by being looked at", async () => {
    const channel: string = 'c5b7d1e2-0000-4000-8000-000000000001';
    // The channel's transport is the workspace server; only its notice-clearing is real here.
    const history: HistoryPort = withReadMark({
      markRead: async (): Promise<void> => {},
      clearNotices: (): void => notificationService.markGroupNotificationsAsRead(channel),
    } as unknown as HistoryPort, { store: readMarkStore({ read: async () => null, write: async () => {} }), key: null, onOpening: () => {}, report: () => {} });
    renderSurfaces();
    act(() => { notificationService.addMessageNotification('In Design', 'hi', '31', 'n1', OWN.toString(), { groupId: channel }); });
    expect(surfaces(OWN)).toEqual(allShow(1));
    await act(() => history.markRead(null));
    expect(surfaces(OWN)).toEqual(allShow(0));
  });
});
