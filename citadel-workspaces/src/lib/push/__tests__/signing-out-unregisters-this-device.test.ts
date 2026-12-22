/**
 * Signing an account out unregisters this device's push target from that account's server, while
 * the session can still say so, and leaves every other registration of this browser alone. A
 * failure never stops the sign-out: it is reported, and the registration is kept as leaving, so
 * the account's next open unregisters it; meanwhile it keeps nothing subscribed for itself.
 *
 * Doubles (push-device-fake.ts): the browser, the agent, the server and IndexedDB.
 */
import { describe, expect, it } from 'vitest';
import { enablePush } from '../subscribe';
import { reconcilePush, signOutPush } from '../lifecycle';
import { device, KEY, SUB, type RecordingDevice } from './push-device-fake';
import type { PushAnswer, PushRequest } from '../server-answers';

const NO_ANSWER: Error = new Error('push request: no answer within 15000ms');

function unreachableServer(io: RecordingDevice): RecordingDevice {
  return { ...io, server: { ask: async (_cid: bigint, r: PushRequest): Promise<PushAnswer> => { io.asked.push(r); throw NO_ANSWER; } } };
}

async function twoAccounts(): Promise<RecordingDevice> {
  const io: RecordingDevice = device();
  await enablePush(1n, KEY, io);
  await enablePush(2n, KEY, io);
  io.log.length = 0;
  io.asked.length = 0;
  return io;
}

describe('signing an account out', () => {
  it('unregisters its target and keeps the browser subscribed for the other account', async () => {
    const io: RecordingDevice = await twoAccounts();
    const reported: unknown[] = [];
    expect(await signOutPush(1n, io, (e: unknown): void => { reported.push(e); })).toBe('unregistered');
    expect(io.asked).toEqual([{ UnregisterPushTarget: { device_id: expect.any(String) } }]);
    expect(io.lifecycle.recorded().map((r) => r.cid)).toEqual([2n]);
    expect(await io.current()).toEqual(SUB);
    expect(reported).toEqual([]);
  });

  it('asks nothing for an account this browser never registered', async () => {
    const io: RecordingDevice = await twoAccounts();
    expect(await signOutPush(9n, io, (): void => {})).toBe('not-registered');
    expect(io.asked).toEqual([]);
  });

  it('reports a server that cannot be told, keeps the record as leaving, and unregisters at the next open', async () => {
    const io: RecordingDevice = await twoAccounts();
    const reported: unknown[] = [];
    expect(await signOutPush(1n, unreachableServer(io), (e: unknown): void => { reported.push(e); })).toBe('deferred');
    expect(reported).toEqual([NO_ANSWER]);
    expect(io.lifecycle.recorded()).toContainEqual({ cid: 1n, endpoint: SUB.endpoint, leaving: true });
    expect(io.log).not.toContain('unsubscribe');

    io.asked.length = 0;
    expect(await reconcilePush(1n, io)).toEqual({ status: 'unregistered' });
    expect(io.asked).toEqual([{ UnregisterPushTarget: { device_id: expect.any(String) } }]);
    expect(io.lifecycle.recorded().map((r) => r.cid)).toEqual([2n]);
  });

  it('unsubscribes the browser when the account that could not be told was its last user', async () => {
    const io: RecordingDevice = device();
    await enablePush(1n, KEY, io);
    expect(await signOutPush(1n, unreachableServer(io), (): void => {})).toBe('deferred');
    expect(io.log.at(-1)).toBe('unsubscribe');
  });
});
