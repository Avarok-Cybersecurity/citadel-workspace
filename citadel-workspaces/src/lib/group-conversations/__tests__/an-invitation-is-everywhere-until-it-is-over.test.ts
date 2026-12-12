/**
 * One invitation, every place it is kept: the list that survives a reload, the bell, the device's
 * own notification, and the inviter's word on what the group is.
 *
 * Real: the wire mapping, the stores, the notification service and its OS decision. Faked: the
 * tab's CID, IndexedDB as a Map, and the OS delivery (whose first step is loading the browser's
 * notification surface).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@/lib/notification-service/types';

const h: { disk: Map<string, unknown>; toOs: Notification[]; toasts: Array<Record<string, unknown>> } = vi.hoisted(() => ({ disk: new Map<string, unknown>(), toOs: [], toasts: [] }));
vi.mock('@/lib/storage-utils', async (importOriginal: () => Promise<typeof import('@/lib/storage-utils')>) => ({
  ...(await importOriginal()),
  dbGet: async (_store: string, key: string): Promise<unknown> => structuredClone(h.disk.get(key)),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { h.disk.set(key, structuredClone(value)); },
}));
vi.mock('@/lib/multi-instance/instance-manager', async (importOriginal: () => Promise<typeof import('@/lib/multi-instance/instance-manager')>) => {
  const { instanceManagerWith } = await import('@/test/instance-manager-double');
  const real: typeof import('@/lib/multi-instance/instance-manager') = await importOriginal();
  return { ...real, instanceManager: instanceManagerWith(real.instanceManager, { get cid(): bigint { return 100n; } }) };
});
vi.mock('@/lib/notification-service/os-delivery', () => ({ lazyOsDelivery: async (n: Notification): Promise<void> => { h.toOs.push(n); } }));
vi.mock('@/hooks/use-toast', () => ({ toast: (t: Record<string, unknown>): void => { h.toasts.push(t); } }));

interface App {
  invites: typeof import('../group-invites');
  events: typeof import('@/lib/event-emitter')['eventEmitter'];
  bell: () => Notification[];
}

/** The app as a fresh page load has it: new modules, the same disk. */
async function load(): Promise<App> {
  vi.resetModules();
  const invites: typeof import('../group-invites') = await import('../group-invites');
  const { bindGroupInvites } = await import('../bind-group-invites');
  const { bindGroupRemovalNotice } = await import('../group-removal-notice');
  const { notificationService } = await import('@/lib/notification-service');
  const { eventEmitter } = await import('@/lib/event-emitter');
  bindGroupRemovalNotice((): undefined => undefined);
  bindGroupInvites((): boolean => false);
  await invites.restorePendingInvites();
  return { invites, events: eventEmitter, bell: (): Notification[] => notificationService.getNotificationsForCid('100') };
}
const invitation = (mgid: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ groupId: `9:${mgid}`, groupName: '', inviterId: '9', inviterUsername: 'alice', ...over });
const details = (app: App, from: bigint): void => app.events.emit('group:invite-details', { peerCid: from, payload: { group_id: '9:1', name: 'Design', members: [{ cid: 9n, username: 'alice' }] } });
const persisted = (): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, 5); });

beforeEach((): void => {
  h.disk.clear(); h.toOs.length = 0; h.toasts.length = 0;
  vi.stubGlobal('Notification', { permission: 'granted' });
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
});
afterEach((): void => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('an invitation', () => {
  it('is in the bell and tells the device once, with the window behind', async () => {
    const app: App = await load();
    app.events.emit('group:invite-received', invitation(1));
    app.events.emit('group:invite-received', invitation(1));
    expect(app.bell().map((n) => n.title)).toEqual(['alice invited you to a group']);
    expect(h.toOs.map((n) => n.title)).toEqual(['alice invited you to a group']);
  });

  it('tells the device nothing while the window is in front: the card is there', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const app: App = await load();
    app.events.emit('group:invite-received', invitation(1));
    expect(app.bell()).toHaveLength(1);
    expect(h.toOs).toEqual([]);
  });

  it('survives a reload, in the bell too, without telling the device again', async () => {
    const before: App = await load();
    before.events.emit('group:invite-received', invitation(1));
    await persisted();
    const after: App = await load();
    expect(after.invites.getPendingInvites().map((i) => i.groupId)).toEqual(['9:1']);
    expect(after.bell()).toHaveLength(1);
    expect(h.toOs).toHaveLength(1);
  });

  it('put away stays put away after a reload, and stays to be answered', async () => {
    const before: App = await load();
    before.events.emit('group:invite-received', invitation(1));
    before.invites.dismissInvite('9:1');
    await persisted();
    const after: App = await load();
    expect(after.invites.getPendingInvites()).toMatchObject([{ groupId: '9:1', dismissed: true }]);
    expect(after.bell()).toHaveLength(1);
  });

  it('leaves the bell when it is over, and the agent\'s list does not bring it back; a new one does', async () => {
    const before: App = await load();
    before.events.emit('group:invite-received', invitation(1));
    before.invites.settleInvite('9:1');
    expect(before.bell()).toEqual([]);
    await persisted();
    const after: App = await load();
    after.events.emit('group:invite-received', invitation(1, { listed: true }));
    expect(after.invites.getPendingInvites()).toEqual([]);
    after.events.emit('group:invite-received', invitation(1));
    expect(after.invites.getPendingInvites()).toHaveLength(1);
  });

  it('whose group ends says so once, and goes', async () => {
    const app: App = await load();
    app.events.emit('group:invite-received', invitation(1));
    app.events.emit('group:deleted', { groupId: '9:1', byOthers: true, reason: 'ClosedByOwner' });
    expect(app.invites.getPendingInvites()).toEqual([]);
    expect(app.bell()).toEqual([]);
    expect(h.toasts.map((t) => t.title)).toEqual(['Invitation no longer available']);
  });
});

describe('what the group is', () => {
  it('is what the inviter says, whichever comes first', async () => {
    for (const first of ['invitation', 'details']) {
      h.disk.clear();
      const app: App = await load();
      if (first === 'details') details(app, 9n);
      app.events.emit('group:invite-received', invitation(1));
      if (first === 'invitation') details(app, 9n);
      expect(app.invites.getPendingInvites(), first).toMatchObject([{ groupName: 'Design', members: [{ cid: 9n, username: 'alice' }] }]);
      expect(app.bell().map((n) => n.title), first).toEqual(['alice invited you to "Design"']);
    }
    expect(h.toOs, 'one notification an invitation, not another when its name comes').toHaveLength(2);
  });

  it('is never taken from anyone else', async () => {
    const app: App = await load();
    app.events.emit('group:invite-received', invitation(1));
    details(app, 666n);
    expect(app.invites.getPendingInvites()[0].groupName).toBe('');
  });
});
