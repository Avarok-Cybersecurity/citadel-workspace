/**
 * A recording device for push tests: support, permission, the service worker's wake key, the
 * agent's certificate and the workspace server, each answering as the real one does.
 */
import type { BrowserSubscription, PushDeviceIO } from '../subscribe';
import type { PushAnswer, PushRequest, ServerPushKey } from '../server-answers';
import type { PushSupport } from '../support';
import { SignInNeeded, type PushDeviceCertificate } from '../device-certificate';
import type { PushLifecycleStore, PushRegistration, RegistrationsChange } from '../lifecycle-store';

/** The server's wake key (ML-DSA-44, 1312 bytes), as base64url. */
export const WAKE_VERIFYING_KEY: string = 'Cg'.padEnd(1750, 'o');
/** What the server pushes with: a VAPID key whose bytes are 4,1,2, and its wake key. */
export const KEY: ServerPushKey = { applicationServerKey: 'BAEC', wakeVerifyingKey: WAKE_VERIFYING_KEY };
export const SUB: BrowserSubscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: Uint8Array.of(4, 1, 2), auth: Uint8Array.of(9, 9) };

/** The browser's lifecycle records in memory (lifecycle-idb.ts keeps them in IndexedDB). */
export type MemoryLifecycle = PushLifecycleStore & { recorded: () => readonly PushRegistration[]; serverKey: () => Uint8Array | null; markResubscribed: () => void };

export function memoryLifecycle(): MemoryLifecycle {
  let list: readonly PushRegistration[] = [];
  let key: Uint8Array | null = null;
  let resubscribed: boolean = false;
  return {
    update: async (change: RegistrationsChange): Promise<readonly PushRegistration[]> => { list = change(list); return list; },
    rememberServerKey: async (k: Uint8Array): Promise<void> => { key = k; },
    takeResubscribed: async (): Promise<boolean> => { const was: boolean = resubscribed; resubscribed = false; return was; },
    recorded: (): readonly PushRegistration[] => list,
    serverKey: (): Uint8Array | null => key,
    markResubscribed: (): void => { resubscribed = true; },
  };
}

/** `renew`: the browser's subscription is replaced by one at `endpoint`, as a renewal by the worker leaves it. */
export type RecordingDevice = PushDeviceIO & { log: string[]; asked: PushRequest[]; lifecycle: MemoryLifecycle; renew: (endpoint: string) => void; trusted: Map<string, Uint8Array>;
  /** Whether the agent wants a sign-in here before it vouches for the wake key. */
  signIn: { needed: boolean } };

/** The device's wake key's public half: 1184 bytes, whose base64url starts "BwcH". */
export const WAKE_KEY: Uint8Array = new Uint8Array(1184).fill(7);
/** This device's certified id and certificate, as the agent shows them. */
export const CERTIFIED: PushDeviceCertificate = { deviceId: '0123456789abcdef0123456789abcdef', certificate: 'Q0VSVA' };

export function device(opts: { support?: PushSupport; permission?: NotificationPermission; answers?: Partial<Record<string, PushAnswer>>; subscribed?: boolean; wakeKeyFails?: boolean; uncertified?: boolean } = {}): RecordingDevice {
  const log: string[] = [];
  const asked: PushRequest[] = [];
  let current: BrowserSubscription | null = opts.subscribed ? SUB : null;
  const answerFor = (r: PushRequest): PushAnswer => {
    const name: string = typeof r === 'string' ? r : Object.keys(r)[0];
    const given: PushAnswer | undefined = opts.answers?.[name];
    if (given) return given;
    if (r === 'GetPushKey') return { kind: 'key', ...KEY };
    if ('RegisterPushTarget' in r) return { kind: 'registered', deviceId: r.RegisterPushTarget.device_id };
    return { kind: 'unregistered', deviceId: r.UnregisterPushTarget.device_id };
  };
  const trusted: Map<string, Uint8Array> = new Map();
  const signIn: { needed: boolean } = { needed: false };
  return {
    log, asked, trusted, signIn,
    lifecycle: memoryLifecycle(),
    renew: (endpoint: string): void => { current = { ...SUB, endpoint }; },
    support: (): PushSupport => opts.support ?? { kind: 'supported' },
    requestPermission: async (): Promise<NotificationPermission> => { log.push('permission'); return opts.permission ?? 'granted'; },
    current: async (): Promise<BrowserSubscription | null> => current,
    // As PushManager.subscribe: the subscription already held, or a new one.
    subscribe: async (key: Uint8Array): Promise<BrowserSubscription> => { log.push(`subscribe:${Array.from(key).join(',')}`); current = current ?? SUB; return current; },
    unsubscribe: async (): Promise<void> => { log.push('unsubscribe'); current = null; },
    deviceId: async (): Promise<string> => CERTIFIED.deviceId,
    certificate: async (_cid: bigint, wakeKey: Uint8Array): Promise<PushDeviceCertificate> => {
      log.push(`certificate:${wakeKey === WAKE_KEY ? 'the wake key' : 'another key'}`);
      if (signIn.needed) throw new SignInNeeded('finished at your next sign-in here');
      if (opts.uncertified) throw new Error('this device has no certificate for its wake key');
      return CERTIFIED;
    },
    wakeKey: async (): Promise<Uint8Array> => {
      log.push('wake-key');
      if (opts.wakeKeyFails) throw new Error('the service worker did not hand over the wake key');
      return WAKE_KEY;
    },
    trust: async (deviceId: string, verifyingKey: Uint8Array): Promise<void> => { log.push('trust'); trusted.set(deviceId, verifyingKey); },
    forget: async (deviceId: string): Promise<void> => { log.push('forget'); trusted.delete(deviceId); },
    server: { ask: async (_cid: bigint, r: PushRequest): Promise<PushAnswer> => { log.push(`ask:${typeof r === 'string' ? r : Object.keys(r)[0]}`); asked.push(r); return answerFor(r); } },
  };
}
