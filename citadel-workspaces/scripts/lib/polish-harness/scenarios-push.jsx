/** "Notifications on this device" (settings/PushNotificationsSection.tsx) in each state a person can meet, over a scripted device. */
import { PushNotificationsSection } from '@/components/settings/PushNotificationsSection';

const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/harness', p256dh: Uint8Array.of(4), auth: Uint8Array.of(1) };

/** The browser's lifecycle records (lib/push/lifecycle-store.ts), in memory: what lifecycle-idb.ts keeps in IndexedDB. */
function memoryLifecycle() {
  let list = [];
  return {
    update: async (change) => { list = change(list); return list; },
    rememberServerKey: async () => undefined,
    takeResubscribed: async () => false,
  };
}

/**
 * A device whose browser support, server key and registration answer as the scenario says.
 * @param {{ support?: import('@/lib/push/support').PushSupport, key?: import('@/lib/push/server-answers').PushAnswer, register?: 'registered' | 'fails' }} answers
 */
function device({ support = { kind: 'supported' }, key = { kind: 'key', applicationServerKey: 'BAEC', wakeVerifyingKey: null }, register = 'registered' }) {
  let current = null;
  return {
    support: () => support,
    requestPermission: async () => 'granted',
    current: async () => current,
    subscribe: async () => { current = SUB; return SUB; },
    unsubscribe: async () => { current = null; },
    deviceId: async () => '0123456789abcdef0123456789abcdef',
    certificate: async () => ({ deviceId: '0123456789abcdef0123456789abcdef', certificate: 'Q0VSVA' }),
    wakeKey: async () => new Uint8Array(1184),
    trust: async () => undefined,
    forget: async () => undefined,
    lifecycle: memoryLifecycle(),
    server: {
      ask: async (_cid, request) => {
        if (request === 'GetPushKey') return key;
        if ('RegisterPushTarget' in request) {
          if (register === 'fails') throw new Error('push request: no answer within 15000ms');
          return { kind: 'registered', deviceId: request.RegisterPushTarget.device_id };
        }
        return { kind: 'unregistered', deviceId: request.UnregisterPushTarget.device_id };
      },
    },
  };
}

const Section = ({ io }) => (
  <div style={{ padding: 16, maxWidth: 640 }}>
    <PushNotificationsSection cid={7n} io={io} />
  </div>
);

export const PUSH_SCENARIOS = {
  'push-off': () => <Section io={device({})} />,
  'push-ios-browser-tab': () => <Section io={device({ support: { kind: 'ios-needs-home-screen' } })} />,
  'push-server-sends-none': () => <Section io={device({ key: { kind: 'unavailable', reason: 'this workspace server does not send push notifications' } })} />,
  'push-register-fails': () => <Section io={device({ register: 'fails' })} />,
};
