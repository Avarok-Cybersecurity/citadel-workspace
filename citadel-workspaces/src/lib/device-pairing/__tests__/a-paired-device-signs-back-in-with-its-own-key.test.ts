import { describe, expect, it } from 'vitest';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { connectFactorFields } from '@/lib/sign-in/factors';
import type { ConnectOutcome } from '@/lib/connection/await-connect-outcome';
import type { StoredSession } from '@/types/session-types';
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
    expect((refused as Error).message).toMatch(/removed from the account\. Sign in with your password or security key/);
  });

  it('is found by its username and server, however the server is written, and only while the record says so', () => {
    const stored: StoredSession = { username: 'alice', serverAddress: 'acme.work.avarok.net', fullName: 'A', lastConnected: 1, signsInWithDeviceKey: true, sessionSecuritySettings: ACCOUNT.settings };
    expect(deviceKeyAccount([stored], 'alice', 'wss://acme.work.avarok.net/')).toBe(stored);
    expect(deviceKeyAccount([stored], 'bob', 'acme.work.avarok.net')).toBeNull();
    expect(deviceKeyAccount([stored], 'alice', 'other.work.avarok.net')).toBeNull();
    expect(deviceKeyAccount([{ ...stored, signsInWithDeviceKey: undefined }], 'alice', 'acme.work.avarok.net')).toBeNull();
  });
});
