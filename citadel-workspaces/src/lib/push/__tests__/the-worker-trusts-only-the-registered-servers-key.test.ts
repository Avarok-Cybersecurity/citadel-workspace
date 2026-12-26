/**
 * What the service worker is told to trust a push's signed notice from (wake-anchor.ts): turning
 * push on hands it the server's wake key for this device before the server is told, turning it off
 * takes it back, an older server that names no wake key is trusted with nothing, and a key that is
 * not one is refused before anything is subscribed.
 */
import { describe, expect, it } from 'vitest';
import { disablePush, enablePush } from '../subscribe';
import { readPushAnswer } from '../server-answers';
import { anchoredFrom, WAKE_VERIFYING_KEY_LENGTH } from '../wake-anchor';
import { CERTIFIED, device, KEY, WAKE_VERIFYING_KEY, type RecordingDevice } from './push-device-fake';

describe("the server's wake key", () => {
  // Control: trust after RegisterPushTarget in registerDevice -> 'trust' follows the ask, and a
  // notice pushed between the two is shown without being handed to the page.
  it('is handed to the worker for this device before the server is told of it', async () => {
    const io: RecordingDevice = device();
    await enablePush(7n, KEY, io);
    expect(io.log.indexOf('trust')).toBeLessThan(io.log.indexOf('ask:RegisterPushTarget'));
    expect(io.trusted.get(CERTIFIED.deviceId)).toHaveLength(WAKE_VERIFYING_KEY_LENGTH);
  });

  it('is taken back when push is turned off', async () => {
    const io: RecordingDevice = device();
    await enablePush(7n, KEY, io);
    await disablePush(7n, io);
    expect(io.trusted.size).toBe(0);
  });

  it('is not given for an older server that names none, whose pushes are then shown generically', async () => {
    const io: RecordingDevice = device();
    expect(await enablePush(7n, { ...KEY, wakeVerifyingKey: null }, io)).toMatchObject({ status: 'on' });
    expect(io.trusted.size).toBe(0);
  });

  it('refuses a key that is not one, before anything is subscribed', async () => {
    const io: RecordingDevice = device();
    await expect(enablePush(7n, { ...KEY, wakeVerifyingKey: 'AAAA' }, io)).rejects.toThrow(/not one/);
    expect(io.log).not.toContain('subscribe:4,1,2');
  });

  it('is read from the server answer, and an answer whose wake key is not base64url is no answer', () => {
    const answer: unknown = { PushKey: { application_server_key: 'BAEC', wake_verifying_key: WAKE_VERIFYING_KEY } };
    expect(readPushAnswer(answer)).toEqual({ kind: 'key', ...KEY });
    expect(readPushAnswer({ PushKey: { application_server_key: 'BAEC', wake_verifying_key: 'a b' } })).toBeNull();
  });

  it("reads the worker's answer, and anything but {ok} as a failure", () => {
    expect(() => anchoredFrom({ ok: true })).not.toThrow();
    for (const other of [null, {}, { ok: 'yes' }, { error: 'quota' }]) expect(() => anchoredFrom(other)).toThrow(/did not keep/);
  });
});
