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
 *
 * The browser's one subscription is shared by every account it registered (lifecycle-store.ts):
 * each registration is recorded, and the browser unsubscribes only when the last one goes.
 */
import type { PushSupport } from './support';
import type { PushSubscriptionOutcome } from '@/lib/mobile-onboarding/lane-seams';
import type { PushAnswer, RegisterPushTarget, ServerPushKey } from './server-answers';
import { wakeVerifyingKey } from './wake-anchor';
import type { PushServerPort } from './push-server-port';
import { fromBase64url, toBase64url } from './device-id';
import { SignInNeeded, type PushDeviceCertificate } from './device-certificate';
import { inUse, recordOf, registered, unchanged, unregistered, waitsForSignIn, type PushLifecycleStore, type PushRegistration } from './lifecycle-store';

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
  /** The service worker trusts notices `verifyingKey` signs for `deviceId` (wake-anchor.ts). */
  trust(deviceId: string, verifyingKey: Uint8Array): Promise<void>;
  /** ...and no longer does. */
  forget(deviceId: string): Promise<void>;
  server: PushServerPort;
  /** Which accounts this browser registered, and what the worker needs to renew the subscription. */
  lifecycle: PushLifecycleStore;
}

export type PushState =
  | { status: 'blocked'; support: Exclude<PushSupport, { kind: 'supported' }> }
  | { status: 'unavailable'; reason: string }
  | { status: 'off'; pushKey: ServerPushKey }
  | { status: 'on'; pushKey: ServerPushKey }
  /** Turned on; it finishes once the person has signed in here. */
  | { status: 'waits-for-sign-in'; pushKey: ServerPushKey };

export type EnableOutcome =
  | { status: 'on'; pushKey: ServerPushKey }
  | { status: 'waits-for-sign-in'; pushKey: ServerPushKey }
  | { status: 'permission-refused'; permission: NotificationPermission }
  | { status: 'unavailable'; reason: string };

export async function checkPush(cid: bigint, io: PushDeviceIO): Promise<PushState> {
  const support: PushSupport = io.support();
  if (support.kind !== 'supported') return { status: 'blocked', support };
  const answer: PushAnswer = await io.server.ask(cid, 'GetPushKey');
  if (answer.kind === 'unavailable') return { status: 'unavailable', reason: answer.reason };
  if (answer.kind !== 'key') throw new Error(`GetPushKey was answered with ${answer.kind}`);
  if (recordOf(await io.lifecycle.update(unchanged), cid)?.waits !== undefined) return { status: 'waits-for-sign-in', pushKey: serverPushKey(answer) };
  const subscribed: boolean = (await io.current()) !== null;
  return { status: subscribed ? 'on' : 'off', pushKey: serverPushKey(answer) };
}

/** The key out of a `key` answer. */
export const serverPushKey = (answer: ServerPushKey): ServerPushKey => ({ applicationServerKey: answer.applicationServerKey, wakeVerifyingKey: answer.wakeVerifyingKey });

/** From the click. `pushKey` is what `checkPush` found. */
export async function enablePush(cid: bigint, pushKey: ServerPushKey, io: PushDeviceIO): Promise<EnableOutcome> {
  const permission: NotificationPermission = await io.requestPermission();
  if (permission !== 'granted') return { status: 'permission-refused', permission };
  return registerDevice(cid, pushKey, io);
}

/** Onboarding's tap asked for `permission` already; the rest is enablePush's. */
export async function subscribeWithPermission(permission: Promise<NotificationPermission>, cid: bigint, io: PushDeviceIO): Promise<PushSubscriptionOutcome> {
  if ((await permission) !== 'granted') return 'denied';
  const answer: PushAnswer = await io.server.ask(cid, 'GetPushKey');
  if (answer.kind === 'unavailable') return 'unsupported';
  if (answer.kind !== 'key') throw new Error(`GetPushKey was answered with ${answer.kind}`);
  const outcome: EnableOutcome = await registerDevice(cid, serverPushKey(answer), io);
  if (outcome.status === 'waits-for-sign-in') return 'waits-for-sign-in';
  return outcome.status === 'on' ? 'subscribed' : 'unsupported';
}

/**
 * With permission granted: the wake key first (no subscription is made for a device without one),
 * then subscribe and register. Also how a renewed subscription is registered again (lifecycle.ts):
 * subscribing with the key already in use hands back the subscription the browser holds.
 * The worker is handed the server's wake key for this device before the server is told, so no
 * notice signed for the device arrives before the worker can check it.
 */
export async function registerDevice(cid: bigint, pushKey: ServerPushKey, io: PushDeviceIO): Promise<EnableOutcome> {
  const wakeKey: Uint8Array = await io.wakeKey();
  let certified: PushDeviceCertificate;
  try {
    certified = await io.certificate(cid, wakeKey);
  } catch (error: unknown) {
    if (!(error instanceof SignInNeeded)) throw error;
    await io.lifecycle.update(waitsForSignIn(cid));
    return { status: 'waits-for-sign-in', pushKey };
  }
  if (pushKey.wakeVerifyingKey !== null) await io.trust(certified.deviceId, wakeVerifyingKey(pushKey.wakeVerifyingKey));
  const serverKey: Uint8Array = fromBase64url(pushKey.applicationServerKey);
  const subscription: BrowserSubscription = await io.subscribe(serverKey);
  await io.lifecycle.rememberServerKey(serverKey);
  const answer: PushAnswer = await io.server.ask(cid, {
    RegisterPushTarget: {
      device_id: certified.deviceId, endpoint: subscription.endpoint, p256dh: toBase64url(subscription.p256dh), auth: toBase64url(subscription.auth), wake_key: toBase64url(wakeKey),
      device_certificate: certified.certificate,
    },
  });
  if (answer.kind === 'registered') {
    await io.lifecycle.update(registered(cid, subscription.endpoint));
    return { status: 'on', pushKey };
  }
  // The server refused it: a browser subscription nobody will push to is dropped, not kept.
  await releaseThisBrowser(cid, io);
  if (answer.kind === 'unavailable') return { status: 'unavailable', reason: answer.reason };
  throw new Error(`RegisterPushTarget was answered with ${answer.kind}`);
}

/** Server first: if it cannot be told, the subscription stays, and saying "off" would be untrue. */
export async function disablePush(cid: bigint, io: PushDeviceIO): Promise<void> {
  // Never finished: no server knows this device, and it has no certificate to be named by.
  if (recordOf(await io.lifecycle.update(unchanged), cid)?.waits === 'first') return releaseThisBrowser(cid, io);
  const deviceId: string = await io.deviceId(cid);
  const answer: PushAnswer = await io.server.ask(cid, { UnregisterPushTarget: { device_id: deviceId } });
  if (answer.kind !== 'unregistered' && answer.kind !== 'unavailable') throw new Error(`UnregisterPushTarget was answered with ${answer.kind}`);
  await io.forget(deviceId);
  await releaseThisBrowser(cid, io);
}

/** `cid` no longer uses this browser's subscription; the browser unsubscribes if nobody else does. */
export async function releaseThisBrowser(cid: bigint, io: PushDeviceIO): Promise<void> {
  const left: readonly PushRegistration[] = await io.lifecycle.update(unregistered(cid));
  if (!inUse(left)) await io.unsubscribe();
}
