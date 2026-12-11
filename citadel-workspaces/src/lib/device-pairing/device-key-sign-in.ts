/**
 * Signing in with this device's own key: an account another device added this one to, which the
 * agent here can sign in to with nothing typed (the agent's Connect with no factors).
 *
 * A session opened this way is not kept by the agent: the server grants a stay-signed-in credential
 * only to a sign-in proved another way. The key itself is what brings the device back.
 */
import type { ConnectOutcome } from '@/lib/connection/await-connect-outcome';
import { sameAddress } from '@/lib/sessions/same-server';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import type { StoredSession } from '@/types/session-types';
import { DEVICE_KEY_COPY } from './pairing-copy';

export interface DeviceAccount { username: string; serverAddress: string; settings: SessionSecuritySettings }

export interface DeviceKeyIO {
  /** One Connect offering only the device's key, and the agent's answer to it. */
  connect: (account: DeviceAccount) => Promise<ConnectOutcome>;
}

/** The server did not take this device's key, as it does not once the device was removed. */
export class DeviceKeyRefused extends Error {
  constructor() {
    super(DEVICE_KEY_COPY.refused);
    this.name = 'DeviceKeyRefused';
  }
}

/**
 * The SDK's words for a device the server does not know: it stops at the first packet
 * (PreconnectRefused, 540) or at the proof (PqSignInFailed, 342). Neither says why, by design.
 */
const REFUSED: RegExp = /the server refused this connect|authentication failed/i;

export async function signInWithDeviceKey(io: DeviceKeyIO, account: DeviceAccount): Promise<bigint> {
  const outcome: ConnectOutcome = await io.connect(account);
  if (outcome.kind !== 'failed') return outcome.cid;
  if (REFUSED.test(outcome.message)) throw new DeviceKeyRefused();
  throw new Error(outcome.message);
}

/** The stored account `username` on `server` when this device has a key of its own for it. */
export function deviceKeyAccount(stored: readonly StoredSession[], username: string, server: string): StoredSession | null {
  return stored.find((s: StoredSession): boolean =>
    s.signsInWithDeviceKey === true && s.username === username && sameAddress(s.serverAddress, server)) ?? null;
}
