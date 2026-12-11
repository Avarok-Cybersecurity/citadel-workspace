/**
 * Bringing back, unasked, the session of an account this device has a key of its own for: the
 * in-page agent that held it ended (a reload, a crash), and the agent keeps no such session
 * (device-key-sign-in.ts). Only for an account this browser still has a record of, so never after
 * a deliberate sign-out, and only once a kept session has had its time to return by itself.
 */
import { connectionManager } from '@/lib/connection';
import { errorLog } from '@/lib/debug-config';
import type { StoredSession } from '@/types/session-types';
import { browserDeviceKey } from './browser-device-key';
import { deviceKeyAccount, DeviceKeyRefused, signInWithDeviceKey, type DeviceKeyIO } from './device-key-sign-in';

export type OwnKeyReturn =
  | { kind: 'no-key' }
  | { kind: 'signed-in' }
  /** The server did not take the key; `reason` is the sentence for the person. */
  | { kind: 'refused'; reason: string }
  /** It did not get an answer, or not a final one: worth waiting for, or trying again. */
  | { kind: 'failed' };

export async function returnWithOwnKey(
  account: { username: string; server: string },
  io: DeviceKeyIO = browserDeviceKey(),
  records: () => readonly StoredSession[] = (): readonly StoredSession[] => connectionManager.getStoredSessionsArray(),
): Promise<OwnKeyReturn> {
  const stored: StoredSession | null = deviceKeyAccount(records(), account.username, account.server);
  if (stored === null) return { kind: 'no-key' };
  try {
    await signInWithDeviceKey(io, { username: stored.username, serverAddress: stored.serverAddress, settings: stored.sessionSecuritySettings });
    return { kind: 'signed-in' };
  } catch (error: unknown) {
    if (error instanceof DeviceKeyRefused) return { kind: 'refused', reason: error.message };
    errorLog('DeviceKey', 'This device could not sign back in with its own key', error);
    return { kind: 'failed' };
  }
}
