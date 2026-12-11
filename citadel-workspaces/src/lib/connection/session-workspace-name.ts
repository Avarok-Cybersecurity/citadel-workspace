/**
 * Records, on a stored session, the name of the workspace it belongs to, as last seen while signed
 * in there. The first screen names a saved account's card by it: a signed-out account cannot ask
 * its server what the workspace is called. Kept in the account record, beside the role the
 * switcher shows (session-management.ts), so there is one place a device remembers an account.
 */
import type { StoredSession } from '@/types/session-types';
import type { ConnectionState } from './state';

export async function updateSessionWorkspaceName(
  username: string, serverAddress: string, workspaceName: string,
  state: ConnectionState, storeSessionFn: (session: StoredSession) => Promise<void>,
): Promise<void> {
  const name: string = workspaceName.trim();
  if (name === '') return;
  const session: StoredSession | undefined = state.findSession(username, serverAddress);
  // Unchanged is not rewritten: this runs whenever the workspace's record re-renders.
  if (session && session.workspaceName !== name) {
    session.workspaceName = name;
    await storeSessionFn(session);
  }
}
