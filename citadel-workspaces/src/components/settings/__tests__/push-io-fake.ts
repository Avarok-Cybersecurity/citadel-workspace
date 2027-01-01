/** The browser and the server as the push control meets them: what each was asked, in order, in `log`. */
import type { BrowserSubscription, PushDeviceIO } from '@/lib/push/subscribe';
import type { PushAnswer, PushRequest } from '@/lib/push/server-answers';
import { SignInNeeded } from '@/lib/push/device-certificate';
import type { PushSupport } from '@/lib/push/support';
import { memoryLifecycle } from '@/lib/push/__tests__/push-device-fake';

const SUB: BrowserSubscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: Uint8Array.of(4), auth: Uint8Array.of(1) };

export type FakeIO = PushDeviceIO & { log: string[] };

export function fakeIO(support: PushSupport, opts: { permission?: NotificationPermission; key?: PushAnswer; registerFailures?: number; signIn?: { needed: boolean } } = {}): PushDeviceIO & { log: string[] } {
  let registerFailures: number = opts.registerFailures ?? 0;
  const log: string[] = [];
  let current: BrowserSubscription | null = null;
  return {
    log,
    support: (): PushSupport => support,
    requestPermission: async (): Promise<NotificationPermission> => { log.push('permission'); return opts.permission ?? 'granted'; },
    current: async (): Promise<BrowserSubscription | null> => current,
    subscribe: async (): Promise<BrowserSubscription> => { log.push('subscribe'); current = SUB; return SUB; },
    unsubscribe: async (): Promise<void> => { log.push('unsubscribe'); current = null; },
    deviceId: async (): Promise<string> => '0123456789abcdef0123456789abcdef',
    certificate: async (): Promise<{ deviceId: string; certificate: string }> => {
      if (opts.signIn?.needed) throw new SignInNeeded('finished at your next sign-in here');
      return { deviceId: '0123456789abcdef0123456789abcdef', certificate: 'Q0VSVA' };
    },
    wakeKey: async (): Promise<Uint8Array> => new Uint8Array(1184).fill(7),
    trust: async (): Promise<void> => undefined,
    forget: async (): Promise<void> => undefined,
    lifecycle: memoryLifecycle(),
    server: {
      ask: async (_cid: bigint, r: PushRequest): Promise<PushAnswer> => {
        if (r === 'GetPushKey') return opts.key ?? { kind: 'key', applicationServerKey: 'BAEC', wakeVerifyingKey: null };
        if ('RegisterPushTarget' in r) {
          log.push('register');
          if (registerFailures > 0) { registerFailures -= 1; throw new Error('push request: no answer within 15000ms'); }
          return { kind: 'registered', deviceId: r.RegisterPushTarget.device_id };
        }
        log.push('unregister');
        return { kind: 'unregistered', deviceId: r.UnregisterPushTarget.device_id };
      },
    },
  };
}
