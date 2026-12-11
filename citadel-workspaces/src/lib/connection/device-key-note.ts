/** Records that this device signs in to a stored account with a key of its own (lib/device-pairing/device-key-sign-in.ts). */
import type { ConnectionState } from './state';
import type { ConnectionIO } from './io';
import type { StoredSession } from '@/types/session-types';
import { storeSession } from './session-management';

export async function noteDeviceKey(
  username: string, serverAddress: string, state: ConnectionState, io: ConnectionIO,
): Promise<void> {
  const session: StoredSession | undefined = state.findSession(username, serverAddress);
  if (session !== undefined) await storeSession({ ...session, signsInWithDeviceKey: true }, state, io);
}
