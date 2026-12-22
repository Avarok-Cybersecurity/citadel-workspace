/**
 * One origin holds one PushSubscription, shared by every account and server this browser
 * registered it with. Turning push off for one of them unregisters that one and unsubscribes the
 * browser only when no other registration is left; a refused registration likewise drops the
 * subscription only when nobody else uses it.
 *
 * Doubles (push-device-fake.ts): the browser's PushManager, the agent, the workspace server and the
 * lifecycle records' IndexedDB, none of which exist under vitest; subscribe.ts is the real code.
 */
import { describe, expect, it } from 'vitest';
import { disablePush, enablePush } from '../subscribe';
import { device, KEY, SUB, type RecordingDevice } from './push-device-fake';
import type { PushRegistration } from '../lifecycle-store';

const cids = (io: RecordingDevice): bigint[] => io.lifecycle.recorded().map((r: PushRegistration): bigint => r.cid);

describe('turning push off where two accounts registered this browser', () => {
  it('keeps the browser subscribed for the other, then unsubscribes with the last', async () => {
    const io: RecordingDevice = device();
    await enablePush(1n, KEY, io);
    await enablePush(2n, KEY, io);
    expect(io.lifecycle.recorded()).toEqual([{ cid: 1n, endpoint: SUB.endpoint, leaving: false }, { cid: 2n, endpoint: SUB.endpoint, leaving: false }]);

    await disablePush(1n, io);
    expect(io.log).not.toContain('unsubscribe');
    expect(await io.current()).toEqual(SUB);
    expect(cids(io)).toEqual([2n]);

    await disablePush(2n, io);
    expect(io.log.at(-1)).toBe('unsubscribe');
    expect(await io.current()).toBeNull();
    expect(cids(io)).toEqual([]);
  });

  it('keeps the subscription when the server refuses a second account', async () => {
    const io: RecordingDevice = device();
    await enablePush(1n, KEY, io);
    const refusing: RecordingDevice = { ...io, server: { ask: async () => ({ kind: 'unavailable', reason: 'too many devices' }) } };
    expect(await enablePush(2n, KEY, refusing)).toEqual({ status: 'unavailable', reason: 'too many devices' });
    expect(io.log).not.toContain('unsubscribe');
    expect(cids(io)).toEqual([1n]);
  });

  it('remembers the server key it subscribed with, for the worker to renew with', async () => {
    const io: RecordingDevice = device();
    await enablePush(1n, KEY, io);
    expect(Array.from(io.lifecycle.serverKey() ?? [])).toEqual([4, 1, 2]);
  });
});
