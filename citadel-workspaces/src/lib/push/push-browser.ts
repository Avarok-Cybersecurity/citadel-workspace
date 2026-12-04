/**
 * `PushDeviceIO` over this browser: its service worker registration's PushManager, the
 * Notification permission, IndexedDB for the device id, and the workspace server.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { websocketService } from '@/lib/websocket-service';
import { pushDeviceId } from './device-id';
import { workspacePushServerPort } from './push-server-port';
import type { PushRequest } from './server-answers';
import type { BrowserSubscription, PushDeviceIO } from './subscribe';
import { pushSupport, type PushSupport } from './support';

/** How long a push request waits for the server. */
const PUSH_REQUEST_TIMEOUT_MS: number = 15_000;

function standalone(): boolean {
  const iosStandalone: unknown = (navigator as Navigator & { standalone?: unknown }).standalone;
  return iosStandalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

export function browserPushSupport(): PushSupport {
  const hasNotification: boolean = 'Notification' in window;
  return pushSupport({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: standalone(),
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification,
    permission: hasNotification ? Notification.permission : null,
  });
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

function bytesOf(subscription: PushSubscription, name: PushEncryptionKeyName): Uint8Array {
  const key: ArrayBuffer | null = subscription.getKey(name);
  if (key === null) throw new Error(`the browser's push subscription has no ${name} key`);
  return new Uint8Array(key);
}

const toBrowserSubscription = (s: PushSubscription): BrowserSubscription => ({ endpoint: s.endpoint, p256dh: bytesOf(s, 'p256dh'), auth: bytesOf(s, 'auth') });

export const browserPushIO: PushDeviceIO = {
  support: browserPushSupport,
  requestPermission: (): Promise<NotificationPermission> => Notification.requestPermission(),
  async current(): Promise<BrowserSubscription | null> {
    const subscription: PushSubscription | null = (await (await registration())?.pushManager.getSubscription()) ?? null;
    return subscription === null ? null : toBrowserSubscription(subscription);
  },
  async subscribe(applicationServerKey: Uint8Array): Promise<BrowserSubscription> {
    const reg: ServiceWorkerRegistration | null = await registration();
    if (reg === null) throw new Error('the app\'s service worker is not running in this browser');
    return toBrowserSubscription(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(applicationServerKey) }));
  },
  async unsubscribe(): Promise<void> {
    const subscription: PushSubscription | null = (await (await registration())?.pushManager.getSubscription()) ?? null;
    if (subscription !== null) await subscription.unsubscribe();
  },
  deviceId: (): Promise<string> => pushDeviceId(
    { get: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key), put: (key: string, value: string): Promise<void> => dbPut('keyValue', key, value) },
    (bytes: Uint8Array): Uint8Array => crypto.getRandomValues(bytes),
  ),
  server: workspacePushServerPort({
    send: (cid: bigint, request: PushRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
    timeoutMs: PUSH_REQUEST_TIMEOUT_MS,
  }),
};
