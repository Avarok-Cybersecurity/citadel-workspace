/**
 * The system notification for a message is taken down by the same read that takes it off the
 * bell: nothing ever closed one, so a message read in the conversation stayed in the system's
 * notification centre (and on a phone's lock screen) after the bell had gone to 0.
 *
 * Stand-ins: the platform's notification surface (a service worker registration that keeps what
 * it shows) and its permission. Real: the service, the agent-event applier, the delivery's tag.
 * Control: make `readSince` report nothing read and the first case fails with the notice still shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { connectionManager } from '@/lib/connection';
import type { CurrentConnectionInfo } from '@/lib/connection/types';
import { notificationService } from '@/lib/notification-service';
import { showBrowserNotification } from '@/lib/notification-service/browser-notification';
import { clearNotices, peerWorld, type PeerWorld } from './unread-world';

const OWN: bigint = 4242n;
const BOB: bigint = 77n;

interface Shown { readonly tag: string; closed: boolean }
let shown: Shown[];
let world: PeerWorld;

const open = (): Shown[] => shown.filter((s: Shown): boolean => !s.closed);

beforeEach(() => {
  shown = [];
  const registration: Partial<ServiceWorkerRegistration> = {
    showNotification: async (_title: string, options?: NotificationOptions): Promise<void> => { shown.push({ tag: options?.tag ?? '', closed: false }); },
    getNotifications: async (filter?: GetNotificationOptions): Promise<Notification[]> =>
      open().filter((s: Shown): boolean => s.tag === filter?.tag).map((s: Shown): Notification => ({ close: (): void => { s.closed = true; } }) as unknown as Notification),
  };
  vi.stubGlobal('Notification', class { static permission: NotificationPermission = 'granted'; });
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve(registration) }, configurable: true });
  vi.spyOn(connectionManager, 'getConnectionInfo').mockImplementation((): CurrentConnectionInfo => ({ cid: OWN }));
  world = peerWorld(OWN, BOB);
});

afterEach(() => {
  world.stop();
  clearNotices();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.restoreAllMocks();
});

describe('a message read in its conversation', () => {
  it('is taken off the system surface it was shown on', async () => {
    await act(() => world.arrives('m1', 1));
    const [notice] = notificationService.getNotifications();
    showBrowserNotification(notice);
    await vi.waitFor(() => expect(open().length).toBeGreaterThan(0));
    await act(() => world.readByAgent(['m1']));
    await vi.waitFor(() => expect(open()).toEqual([]));
  });

  it('leaves the others shown', async () => {
    await act(async () => { await world.arrives('m1', 1); await world.arrives('m2', 2); });
    for (const notice of notificationService.getNotifications()) showBrowserNotification(notice);
    await vi.waitFor(() => expect(new Set(open().map((s: Shown) => s.tag)).size).toBe(2));
    // The agent read only the newest, as a partial read would.
    await act(() => world.apply({ ...updatedEvent('m2') }));
    const left: string | undefined = notificationService.getNotifications().find((n) => n.sourceId === 'm1')?.id;
    await vi.waitFor(() => expect(new Set(open().map((s: Shown) => s.tag))).toEqual(new Set([left])));
  });
});

let seq: bigint = 1000n;
function updatedEvent(id: string): Parameters<PeerWorld['apply']>[0] {
  seq += 1n;
  return {
    cid: OWN, peer_cid: BOB, seq, kind: 'Updated', message_id: null, metadata: null, account_username: 'me', peer_username: 'bob', preview: '', request_id: null,
    message: { id, content: `text of ${id}`, sender_cid: BOB, recipient_cid: OWN, timestamp: 1000, index: 1, status: 'read', message_type: 'text' },
  };
}
