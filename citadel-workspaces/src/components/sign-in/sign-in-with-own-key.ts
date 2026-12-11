/**
 * Signing a stored account back in with this device's own key, nothing typed, ending as every
 * sign-in does.
 */
import { browserDeviceKey } from '@/lib/device-pairing/browser-device-key';
import { DeviceKeyRefused, signInWithDeviceKey } from '@/lib/device-pairing/device-key-sign-in';
import { DEVICE_KEY_COPY } from '@/lib/device-pairing/pairing-copy';
import type { StoredSession } from '@/types/session-types';
import { activateSession } from './activate-session';

export async function signInWithOwnKey(stored: StoredSession): Promise<bigint> {
  const cid: bigint = await signInWithDeviceKey(browserDeviceKey(), {
    username: stored.username, serverAddress: stored.serverAddress, settings: stored.sessionSecuritySettings,
  });
  await activateSession(cid, stored.username, stored.sessionSecuritySettings, stored);
  return cid;
}

/** The sentence a sign-in form opens with after the device's own key did not do it. */
export function ownKeyNotice(error: unknown): string {
  if (error instanceof DeviceKeyRefused) return error.message;
  return DEVICE_KEY_COPY.failed(error instanceof Error ? error.message : String(error));
}
