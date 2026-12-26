import { describe, expect, it } from 'vitest';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { connectFactorFields } from '@/lib/sign-in/factors';
import type { ConnectOutcome } from '@/lib/connection/await-connect-outcome';
import type { StoredSession } from '@/types/session-types';
import { returnWithOwnKey, type OwnKeyReturn } from '../return-with-own-key';
import { deviceKeyAccount, DeviceKeyRefused, signInWithDeviceKey, type DeviceAccount, type DeviceKeyIO } from '../device-key-sign-in';

const ACCOUNT: DeviceAccount = { username: 'alice', serverAddress: 'acme.work.avarok.net', settings: getDefaultSecuritySettings() };
const failed = (message: string): ConnectOutcome => ({ kind: 'failed', cid: 0n, message, reasonCode: null, challenge: null });

const answering = (answer: ConnectOutcome): DeviceKeyIO => ({ connect: async (): Promise<ConnectOutcome> => answer });

describe("a device added by another one", () => {
  it('offers the agent nothing but its own key', () => {
    expect(connectFactorFields('device-key')).toEqual({ password: null, security_key: false, admission_token: null });
    expect(() => connectFactorFields({ password: null, securityKey: false, admissionToken: null })).toThrow();
  });

  it('passes on why a sign-in failed when it was not refused, so it can be tried again', async () => {
    const error: unknown = await signInWithDeviceKey(answering(failed('could not reach the server')), ACCOUNT).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(DeviceKeyRefused);
    expect((error as Error).message).toBe('could not reach the server');
  });

  it.each(['The server refused this connect', 'Authentication failed'])('is told it may have been removed when the server says "%s"', async (said: string) => {
    const refused: unknown = await signInWithDeviceKey(answering(failed(said)), ACCOUNT).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(DeviceKeyRefused);
    expect((refused as Error).message).toMatch(/removed from the account, leave it as it is until the next update, and use another device\. Otherwise, sign in with your password or security key/);
  });

  it('is found by its username and server, however the server is written, and only while the record says so', () => {
    const stored: StoredSession = { username: 'alice', serverAddress: 'acme.work.avarok.net', fullName: 'A', lastConnected: 1, signsInWithDeviceKey: true, sessionSecuritySettings: ACCOUNT.settings };
    expect(deviceKeyAccount([stored], 'alice', 'wss://acme.work.avarok.net/')).toBe(stored);
    expect(deviceKeyAccount([stored], 'bob', 'acme.work.avarok.net')).toBeNull();
    expect(deviceKeyAccount([stored], 'alice', 'other.work.avarok.net')).toBeNull();
    expect(deviceKeyAccount([{ ...stored, signsInWithDeviceKey: undefined }], 'alice', 'acme.work.avarok.net')).toBeNull();
  });

  it('comes back unasked only for an account whose record holds the note, and tells a refusal from a lost connection', async () => {
    const stored: StoredSession = { username: 'alice', serverAddress: 'acme.work.avarok.net', fullName: 'A', lastConnected: 1, signsInWithDeviceKey: true, sessionSecuritySettings: ACCOUNT.settings };
    const account: { username: string; server: string } = { username: 'alice', server: 'wss://acme.work.avarok.net/' };
    const back = (answer: ConnectOutcome, records: StoredSession[]): Promise<OwnKeyReturn> => returnWithOwnKey(account, answering(answer), () => records);
    const connected: ConnectOutcome = { kind: 'connected', cid: 7n };
    expect(await back(connected, [stored])).toEqual({ kind: 'signed-in' });
    // After a deliberate sign-out there is no record.
    expect(await back(connected, [])).toEqual({ kind: 'no-key' });
    expect(await back(failed('The server refused this connect'), [stored])).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/removed/) });
    expect(await back(failed('could not reach the server'), [stored])).toEqual({ kind: 'failed' });
  });
});
