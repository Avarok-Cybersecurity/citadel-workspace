/**
 * The last steps of every sign-in, once the agent has said the account is signed in: label the
 * session from the agent's own list, store it as chosen, select it in this tab, start what a
 * signed-in tab runs, and announce it. A password sign-in and a sign-in with another device end
 * here alike.
 */
// Imported for its side effect: it is the listener for the 'session:activated' this module
// emits. Signed in from a freshly loaded landing page, nothing else had loaded it yet, the event
// reached nobody, and the P2P registry never started (presence unknown, peer lists empty).
import '@/lib/session-startup-service';
import { connectionManager } from '@/lib/connection';
import { eventEmitter } from '@/lib/event-emitter';
import { postAuthSetup } from '@/lib/post-auth-setup';
import { setSelectedUser } from '@/lib/tab-context';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import type { StoredSession } from '@/types/session-types';
import type { SessionInformation } from 'citadel-workspace-client-ts';
import { sessionLabel, type SessionLabel } from '@/lib/sessions/session-label';

/** The session's label, from the agent's live sessions and what this browser stored, if anything. */
export async function labelSession(cid: bigint, username: string, storedSession: StoredSession | undefined): Promise<SessionLabel> {
  connectionManager.invalidateSessionCache();
  const live: SessionInformation[] = await connectionManager.getActiveSessions();
  return sessionLabel(cid, username.trim(), live, storedSession);
}

export async function activateSession(
  cid: bigint, username: string, securitySettings: SessionSecuritySettings, storedSession: StoredSession | undefined,
): Promise<{ serverAddress: string }> {
  const { serverAddress, fullName } = await labelSession(cid, username, storedSession);
  // Stored as chosen: persisting the defaults here meant every reconnect silently downgraded to them.
  await connectionManager.handleAuthSuccess({ username, fullName, serverAddress, securitySettings, cid });
  await setSelectedUser({ selectedUsername: username.trim(), selectedServerAddress: serverAddress, selectedCid: cid });
  await postAuthSetup(cid);
  eventEmitter.emit('session:activated', {
    cid: cid.toString(), username: username.trim(),
    serverAddress, activationType: 'login',
  });
  return { serverAddress };
}
