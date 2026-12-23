/**
 * `PushDeviceIO` over this browser: its service worker registration's PushManager, the
 * Notification permission, the agent for this device's certificate, and the workspace server.
 */
import { websocketService } from '@/lib/websocket-service';
import { certifiedDeviceId, deviceCertificate, type PushDeviceCertificate } from './device-certificate';
import { toBase64url } from './device-id';
import { workspacePushServerPort } from './push-server-port';
import type { PushRequest } from './server-answers';
import type { BrowserSubscription, PushDeviceIO } from './subscribe';
import { browserPushSupport } from './browser-support';
import { askWorkerForWakeKey } from './wake-key';
import { tellWorker, WAKE_ANCHOR_FORGET_MESSAGE_TYPE, WAKE_ANCHOR_MESSAGE_TYPE } from './wake-anchor';
import { indexedDbLifecycle } from './lifecycle-idb';

/** How long a push request waits for the server. */
const PUSH_REQUEST_TIMEOUT_MS: number = 15_000;
/** How long the service worker may take to hand over the wake key: the first time it makes the key pair. */
const WAKE_KEY_TIMEOUT_MS: number = 15_000;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

async function activeWorker(): Promise<ServiceWorker> {
  const worker: ServiceWorker | null = (await registration())?.active ?? null;
  if (worker === null) throw new Error('the app\'s service worker is not running in this browser');
  return worker;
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
  async wakeKey(): Promise<Uint8Array> {
    return askWorkerForWakeKey(await activeWorker(), WAKE_KEY_TIMEOUT_MS);
  },
  async trust(deviceId: string, verifyingKey: Uint8Array): Promise<void> {
    await tellWorker(await activeWorker(), { type: WAKE_ANCHOR_MESSAGE_TYPE, deviceId, verifyingKey }, WAKE_KEY_TIMEOUT_MS);
  },
  async forget(deviceId: string): Promise<void> {
    await tellWorker(await activeWorker(), { type: WAKE_ANCHOR_FORGET_MESSAGE_TYPE, deviceId }, WAKE_KEY_TIMEOUT_MS);
  },
  deviceId: certifiedDeviceId,
  certificate: (cid: bigint, wakeKey: Uint8Array): Promise<PushDeviceCertificate> => deviceCertificate(cid, toBase64url(wakeKey)),
  lifecycle: indexedDbLifecycle((): IDBFactory => indexedDB),
  server: workspacePushServerPort({
    send: (cid: bigint, request: PushRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
    timeoutMs: PUSH_REQUEST_TIMEOUT_MS,
  }),
};
