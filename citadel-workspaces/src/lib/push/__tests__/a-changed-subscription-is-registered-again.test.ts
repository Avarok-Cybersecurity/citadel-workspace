/**
 * The subscription a server was given can change under it: the worker renews it on
 * `pushsubscriptionchange` (Chrome, Firefox, macOS Safari), and iOS replaces it without any event.
 * At every open, and whenever the worker says it renewed one, the page compares the browser's
 * subscription with what it registered for this account and registers again if they differ.
 *
 * Doubles (push-device-fake.ts): the browser, the agent, the server and IndexedDB; lifecycle.ts,
 * subscribe.ts and reconcile-on-open.ts are the real code.
 */
import { describe, expect, it } from 'vitest';
import { enablePush } from '../subscribe';
import { reconcilePush } from '../lifecycle';
import { installPushReconcile } from '../reconcile-on-open';
import { SUBSCRIPTION_CHANGED_MESSAGE_TYPE } from '../lifecycle-store';
import { device, KEY, SUB, type RecordingDevice } from './push-device-fake';

const RENEWED: string = 'https://fcm.googleapis.com/fcm/send/renewed';
const endpointsAsked = (io: RecordingDevice): string[] =>
  io.asked.flatMap((r) => (typeof r !== 'string' && 'RegisterPushTarget' in r ? [r.RegisterPushTarget.endpoint] : []));

async function registeredDevice(): Promise<RecordingDevice> {
  const io: RecordingDevice = device();
  await enablePush(7n, KEY, io);
  io.log.length = 0;
  io.asked.length = 0;
  return io;
}

describe('at an account\'s open', () => {
  it('asks the server nothing while the subscription is the one it registered', async () => {
    const io: RecordingDevice = await registeredDevice();
    expect(await reconcilePush(7n, io)).toEqual({ status: 'current' });
    expect(io.asked).toEqual([]);
  });

  it('registers the renewed endpoint when the browser replaced the subscription (iOS fires no event)', async () => {
    const io: RecordingDevice = await registeredDevice();
    io.renew(RENEWED);
    expect(await reconcilePush(7n, io)).toEqual({ status: 'registered-again' });
    expect(endpointsAsked(io)).toEqual([RENEWED]);
    expect(io.lifecycle.recorded()).toEqual([{ cid: 7n, endpoint: RENEWED, leaving: false }]);
    expect(io.log).not.toContain('permission');
  });

  it('registers again when the worker marked a renewal, even at the same endpoint, once', async () => {
    const io: RecordingDevice = await registeredDevice();
    io.lifecycle.markResubscribed();
    expect(await reconcilePush(7n, io)).toEqual({ status: 'registered-again' });
    expect(endpointsAsked(io)).toEqual([SUB.endpoint]);
    expect(await reconcilePush(7n, io)).toEqual({ status: 'current' });
  });

  it('subscribes again when the browser lost the subscription the account registered', async () => {
    const io: RecordingDevice = await registeredDevice();
    await io.unsubscribe();
    expect(await reconcilePush(7n, io)).toEqual({ status: 'registered-again' });
    expect(await io.current()).toEqual(SUB);
  });

  it('does nothing for an account this browser never registered', async () => {
    const io: RecordingDevice = await registeredDevice();
    io.renew(RENEWED);
    expect(await reconcilePush(8n, io)).toEqual({ status: 'not-registered' });
    expect(io.asked).toEqual([]);
  });
});

describe('the page hears the worker', () => {
  it('reconciles at once, and again on the worker\'s subscription-changed message only', async () => {
    let listener: ((data: unknown) => void) | null = null;
    let runs: number = 0;
    installPushReconcile(
      { onWorkerMessage: (l: (data: unknown) => void): (() => void) => { listener = l; return (): void => {}; } },
      async (): Promise<void> => { runs += 1; },
      (error: unknown): never => { throw error; },
    );
    await Promise.resolve();
    expect(runs).toBe(1);
    (listener as unknown as (data: unknown) => void)({ type: 'citadel-push-wake' });
    (listener as unknown as (data: unknown) => void)({ type: SUBSCRIPTION_CHANGED_MESSAGE_TYPE });
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toBe(2);
  });
});
