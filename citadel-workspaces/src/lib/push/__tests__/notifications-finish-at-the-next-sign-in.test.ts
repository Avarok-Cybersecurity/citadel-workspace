/**
 * An agent may want the person to have signed in on this page before it vouches for a new wake
 * key. Turning notifications on then waits, says so rather than "on", and finishes by itself at
 * the next sign-in. Doubles (push-device-fake.ts): the browser, the agent, the server, IndexedDB.
 */
import { describe, expect, it } from 'vitest';
import { checkPush, disablePush, enablePush, subscribeWithPermission } from '../subscribe';
import { finishAfterSignIn, reconcilePush, signOutPush } from '../lifecycle';
import { device, KEY, SUB, type RecordingDevice } from './push-device-fake';

const registrations = (io: RecordingDevice): number => io.asked.filter((r) => typeof r !== 'string' && 'RegisterPushTarget' in r).length;

async function waiting(): Promise<RecordingDevice> {
  const io: RecordingDevice = device();
  io.signIn.needed = true;
  expect(await enablePush(7n, KEY, io)).toEqual({ status: 'waits-for-sign-in', pushKey: KEY });
  return io;
}

describe('notifications turned on before a sign-in here', () => {
  it('are not on: no server is told, nothing is subscribed, and the settings say what they wait for', async () => {
    const io: RecordingDevice = await waiting();
    expect(registrations(io)).toBe(0);
    expect(await io.current()).toBeNull();
    expect(await checkPush(7n, io)).toMatchObject({ status: 'waits-for-sign-in' });
  });

  it('finish at the sign-in, once, and are on', async () => {
    const io: RecordingDevice = await waiting();
    io.signIn.needed = false;
    expect(await finishAfterSignIn(7n, io)).toEqual({ status: 'registered-again' });
    expect(await checkPush(7n, io)).toMatchObject({ status: 'on' });
    expect(await finishAfterSignIn(7n, io)).toEqual({ status: 'not-registered' });
    expect(registrations(io)).toBe(1);
  });

  it('finish when the account next opens, and keep waiting while there was no sign-in', async () => {
    const io: RecordingDevice = await waiting();
    expect(await reconcilePush(7n, io)).toEqual({ status: 'waits-for-sign-in' });
    io.signIn.needed = false;
    expect(await reconcilePush(7n, io)).toEqual({ status: 'registered-again' });
  });

  it('are left alone by another account\'s sign-in', async () => {
    const io: RecordingDevice = await waiting();
    io.signIn.needed = false;
    expect(await finishAfterSignIn(8n, io)).toEqual({ status: 'not-registered' });
    expect(registrations(io)).toBe(0);
  });

  it('can be turned off, or signed out of, before they finish, with no server to tell', async () => {
    for (const leave of [(io: RecordingDevice): Promise<unknown> => disablePush(7n, io), (io: RecordingDevice): Promise<unknown> => signOutPush(7n, io, (e: unknown): never => { throw e; })]) {
      const io: RecordingDevice = await waiting();
      await leave(io);
      expect(io.lifecycle.recorded()).toEqual([]);
      expect(io.asked).toEqual([]);
    }
  });

  it('tell the server when one that was on is turned off while it waits', async () => {
    const io: RecordingDevice = device();
    await enablePush(7n, KEY, io);
    io.signIn.needed = true;
    io.renew('https://fcm.googleapis.com/fcm/send/renewed');
    expect(await reconcilePush(7n, io)).toEqual({ status: 'waits-for-sign-in' });
    expect(await checkPush(7n, io)).toMatchObject({ status: 'waits-for-sign-in' });
    expect(io.lifecycle.recorded()).toEqual([{ cid: 7n, endpoint: SUB.endpoint, leaving: false, waits: 'again' }]);
    await disablePush(7n, io);
    expect(io.asked.at(-1)).toHaveProperty('UnregisterPushTarget');
  });

  it('are not reported as turned on by the first question', async () => {
    const io: RecordingDevice = device();
    io.signIn.needed = true;
    expect(await subscribeWithPermission(Promise.resolve('granted'), 7n, io)).toBe('waits-for-sign-in');
  });
});
