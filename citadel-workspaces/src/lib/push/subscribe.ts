/**
 * Turning push on and off for this device (the decisions; push-browser.ts binds the browser).
 *
 * `checkPush` runs when the settings open: what this browser can do, whether the server offers
 * push (its key), and whether this device is already subscribed. `enablePush` runs from the
 * person's click and asks for notification permission FIRST, before anything is awaited: Safari
 * grants the prompt only inside the gesture. Then it takes this device's wake key from the
 * service worker (every notice is sealed to it), has the agent show this device's certificate naming
 * it (the server stores nothing the account's identity did not vouch for), subscribes, and
 * registers them with the server.
 * `subscribeWithPermission` is the same for onboarding, whose tap already asked (onboarding-seam.ts).
 */
import type { PushSupport } from './support';
import type { PushSubscriptionOutcome } from '@/lib/mobile-onboarding/lane-seams';
import type { PushAnswer, RegisterPushTarget } from './server-answers';
import type { PushServerPort } from './push-server-port';
import { fromBase64url, toBase64url } from './device-id';
import type { PushDeviceCertificate } from './device-certificate';

/** The browser's subscription, as `PushSubscription` gives it: the request's endpoint, and its keys as bytes. */
export type BrowserSubscription = Pick<RegisterPushTarget, 'endpoint'> & { [K in 'p256dh' | 'auth']: Uint8Array };

export interface PushDeviceIO {
  support(): PushSupport;
  requestPermission(): Promise<NotificationPermission>;
  current(): Promise<BrowserSubscription | null>;
  subscribe(applicationServerKey: Uint8Array): Promise<BrowserSubscription>;
  unsubscribe(): Promise<void>;
  /** This device's id among the account's devices: its certificate's (device-certificate.ts). */
  deviceId(cid: bigint): Promise<string>;
  /** This device's certificate, naming `wakeKey` (device-certificate.ts). */
  certificate(cid: bigint, wakeKey: Uint8Array): Promise<PushDeviceCertificate>;
  /** This device's ML-KEM-768 wake key's public half, from the service worker (wake-key.ts). */
  wakeKey(): Promise<Uint8Array>;
  server: PushServerPort;
}

export type PushState =
  | { status: 'blocked'; support: Exclude<PushSupport, { kind: 'supported' }> }
  | { status: 'unavailable'; reason: string }
  | { status: 'off'; applicationServerKey: string }
  | { status: 'on'; applicationServerKey: string };

export type EnableOutcome =
  | { status: 'on'; applicationServerKey: string }
  | { status: 'permission-refused'; permission: NotificationPermission }
  | { status: 'unavailable'; reason: string };

export async function checkPush(cid: bigint, io: PushDeviceIO): Promise<PushState> {
  const support: PushSupport = io.support();
  if (support.kind !== 'supported') return { status: 'blocked', support };
  const answer: PushAnswer = await io.server.ask(cid, 'GetPushKey');
  if (answer.kind === 'unavailable') return { status: 'unavailable', reason: answer.reason };
  if (answer.kind !== 'key') throw new Error(`GetPushKey was answered with ${answer.kind}`);
  const subscribed: boolean = (await io.current()) !== null;
  return { status: subscribed ? 'on' : 'off', applicationServerKey: answer.applicationServerKey };
}

/** From the click. `applicationServerKey` is what `checkPush` found. */
export async function enablePush(cid: bigint, applicationServerKey: string, io: PushDeviceIO): Promise<EnableOutcome> {
  const permission: NotificationPermission = await io.requestPermission();
  if (permission !== 'granted') return { status: 'permission-refused', permission };
  return registerDevice(cid, applicationServerKey, io);
}

/** Onboarding's tap asked for `permission` already; the rest is enablePush's. */
export async function subscribeWithPermission(permission: Promise<NotificationPermission>, cid: bigint, io: PushDeviceIO): Promise<PushSubscriptionOutcome> {
  if ((await permission) !== 'granted') return 'denied';
  const answer: PushAnswer = await io.server.ask(cid, 'GetPushKey');
  if (answer.kind === 'unavailable') return 'unsupported';
  if (answer.kind !== 'key') throw new Error(`GetPushKey was answered with ${answer.kind}`);
  const outcome: EnableOutcome = await registerDevice(cid, answer.applicationServerKey, io);
  return outcome.status === 'on' ? 'subscribed' : 'unsupported';
}

/** With permission granted: the wake key first (no subscription is made for a device without one), then subscribe and register. */
async function registerDevice(cid: bigint, applicationServerKey: string, io: PushDeviceIO): Promise<EnableOutcome> {
  const wakeKey: Uint8Array = await io.wakeKey();
  const certified: PushDeviceCertificate = await io.certificate(cid, wakeKey);
  const subscription: BrowserSubscription = await io.subscribe(fromBase64url(applicationServerKey));
  const answer: PushAnswer = await io.server.ask(cid, {
    RegisterPushTarget: {
      device_id: certified.deviceId, endpoint: subscription.endpoint, p256dh: toBase64url(subscription.p256dh), auth: toBase64url(subscription.auth), wake_key: toBase64url(wakeKey),
      device_certificate: certified.certificate,
    },
  });
  if (answer.kind === 'registered') return { status: 'on', applicationServerKey };
  // The server refused it: a browser subscription nobody will push to is dropped, not kept.
  await io.unsubscribe();
  if (answer.kind === 'unavailable') return { status: 'unavailable', reason: answer.reason };
  throw new Error(`RegisterPushTarget was answered with ${answer.kind}`);
}

/** Server first: if it cannot be told, the subscription stays, and saying "off" would be untrue. */
export async function disablePush(cid: bigint, io: PushDeviceIO): Promise<void> {
  const answer: PushAnswer = await io.server.ask(cid, { UnregisterPushTarget: { device_id: await io.deviceId(cid) } });
  if (answer.kind !== 'unregistered' && answer.kind !== 'unavailable') throw new Error(`UnregisterPushTarget was answered with ${answer.kind}`);
  await io.unsubscribe();
}
