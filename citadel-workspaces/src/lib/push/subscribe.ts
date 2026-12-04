/**
 * Turning push on and off for this device (the decisions; push-browser.ts binds the browser).
 *
 * `checkPush` runs when the settings open: what this browser can do, whether the server offers
 * push (its key), and whether this device is already subscribed. `enablePush` runs from the
 * person's click and asks for notification permission FIRST, before anything is awaited: Safari
 * grants the prompt only inside the gesture. Then it subscribes and registers with the server.
 */
import type { PushSupport } from './support';
import type { PushAnswer, RegisterPushTarget } from './server-answers';
import type { PushServerPort } from './push-server-port';
import { fromBase64url, toBase64url } from './device-id';

/** The browser's subscription, as `PushSubscription` gives it: the request's endpoint, and its keys as bytes. */
export type BrowserSubscription = Pick<RegisterPushTarget, 'endpoint'> & { [K in 'p256dh' | 'auth']: Uint8Array };

export interface PushDeviceIO {
  support(): PushSupport;
  requestPermission(): Promise<NotificationPermission>;
  current(): Promise<BrowserSubscription | null>;
  subscribe(applicationServerKey: Uint8Array): Promise<BrowserSubscription>;
  unsubscribe(): Promise<void>;
  deviceId(): Promise<string>;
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
  const subscription: BrowserSubscription = await io.subscribe(fromBase64url(applicationServerKey));
  const deviceId: string = await io.deviceId();
  const answer: PushAnswer = await io.server.ask(cid, {
    RegisterPushTarget: { device_id: deviceId, endpoint: subscription.endpoint, p256dh: toBase64url(subscription.p256dh), auth: toBase64url(subscription.auth) },
  });
  if (answer.kind === 'registered') return { status: 'on', applicationServerKey };
  // The server refused it: a browser subscription nobody will push to is dropped, not kept.
  await io.unsubscribe();
  if (answer.kind === 'unavailable') return { status: 'unavailable', reason: answer.reason };
  throw new Error(`RegisterPushTarget was answered with ${answer.kind}`);
}

/** Server first: if it cannot be told, the subscription stays, and saying "off" would be untrue. */
export async function disablePush(cid: bigint, io: PushDeviceIO): Promise<void> {
  const answer: PushAnswer = await io.server.ask(cid, { UnregisterPushTarget: { device_id: await io.deviceId() } });
  if (answer.kind !== 'unregistered' && answer.kind !== 'unavailable') throw new Error(`UnregisterPushTarget was answered with ${answer.kind}`);
  await io.unsubscribe();
}
