/**
 * The one password login, shared by the password form and passkey unlock.
 *
 * Moved out of `useLoginHandler` (an exact move of its connect body, now that
 * two callers need it) so a passkey sign-in reaches the agent through the very
 * Connect a typed password does: the password comes from the envelope instead
 * of the keyboard, and nothing past this point can tell the difference.
 */
import { isConnectAlreadyInProgress } from '@/lib/connection/is-connect-in-progress';
import { websocketService } from "@/lib/websocket-service";
import { connectionManager } from "@/lib/connection";
import { debugLog } from '@/lib/debug-config';
import { awaitConnectOutcome, type ConnectOutcome } from '@/lib/connection/await-connect-outcome';
import { mapSecuritySettings, type SessionSecuritySettings } from '@/lib/security-utils';
import type { StoredSessions, StoredSession } from '@/types/session-types';
import type { SessionInformation } from 'citadel-workspace-client-ts';
import type { SessionLabel } from '@/lib/sessions/session-label';
import { activateSession, labelSession } from './sign-in/activate-session';
import type { SecuritySettingsState } from './useLoginHandler';
import { watchKeyChallenges } from '@/lib/sign-in/challenge-watch';
import type { SignInFactors } from '@/lib/sign-in/types';
import { readAgentAccounts, type AgentAccount } from '@/lib/admission/account-servers';
import { askStoredAccounts } from '@/lib/stored-accounts';
import { requireSignInServer } from '@/lib/sessions/sign-in-server';
import { isRefusedDevice } from '@/lib/sign-in/refused-device';
import { connectRefusal } from '@/lib/connection/connect-refusal';
import { joinLiveSession } from '@/lib/sessions/join-live-session';
import { browserAttach, earnOpenerToken, joinWithProof, type JoinProof } from '@/lib/sessions/attach-session';

export type LoginResult =
  /** keyAsked: whether the server asked this window for a security key. */
  | { kind: 'signed-in'; cid: bigint; messagingReady: boolean; serverAddress: string; keyAsked: boolean }
  /** An existing session was claimed instead; the redirect has already run. */
  | { kind: 'redirected' };

export interface LoginContext {
  redirect: (session: { cid: bigint; username: string; server_address: string }) => Promise<void>;
  /**
   * Whether an account open in another window is joined, both windows kept. False where the user
   * chose to move it here: the Connect takes it, and the other window is told.
   */
  joinLive: boolean;
}

const CONNECT_TIMEOUT_MS: 30000 = 30000;

/**
 * `scope`: the server the form is scoped to, or null. The Connect names the server the
 * agent's account of this username is on, and only when that is the scoped one; otherwise
 * it is refused here, typed, before anything is sent (sign-in-server.ts).
 */
export async function loginWithPassword(
  ctx: LoginContext, username: string, factors: SignInFactors, securitySettings: SecuritySettingsState, scope: string | null,
): Promise<LoginResult> {
  const agentAccounts: AgentAccount[] = await askStoredAccounts(readAgentAccounts);
  // Labels the stored session (the label comes from the agent once it has answered, see
  // session-label), and names the server when an older agent reports none.
  const storedSessions: StoredSessions = connectionManager.getStoredSessions();
  const storedSession: StoredSession | undefined = storedSessions.sessions.find(s => s.username === username.trim());
  const server: string = requireSignInServer(agentAccounts, username, scope, storedSession?.serverAddress.trim() || null);
  const labelFor = (cid: bigint): Promise<SessionLabel> => labelSession(cid, username, storedSession);

  if (ctx.joinLive) {
    connectionManager.invalidateSessionCache();
    const joined: SessionInformation | null = await joinLiveSession({
      sessions: () => connectionManager.getActiveSessionsResult(),
      join: (cid: bigint, proof: JoinProof) => joinWithProof(browserAttach, cid, proof),
    }, username, server, factors);
    if (joined !== null) {
      const { serverAddress } = await labelFor(joined.cid);
      await ctx.redirect({ cid: joined.cid, username: joined.username, server_address: serverAddress });
      return { kind: 'redirected' };
    }
  }

  const requestId: `${string}-${string}-${string}-${string}-${string}` = crypto.randomUUID();
  const outcomePromise: Promise<ConnectOutcome> = awaitConnectOutcome(requestId, CONNECT_TIMEOUT_MS);
  // A PasswordAndKey or KeyOnly account asks this window for a touch mid-Connect.
  const unwatch: () => boolean = watchKeyChallenges(requestId);
  let keyAsked: boolean = false;

  // The settings the user actually chose, not the defaults: `auth-operations`
  // fills `undefined` with `getDefaultSecuritySettings()`, so every choice made
  // in the Security Settings dialog used to die in the hook's state.
  const chosenSettings: SessionSecuritySettings = mapSecuritySettings(securitySettings);
  let outcome: ConnectOutcome;
  try {
    try {
      await websocketService.connect(requestId, username, server, factors, chosenSettings);
    } catch (error) {
      // Nothing will answer a request that was never sent; its timeout must not
      // surface later as an unhandled rejection.
      const _unanswered: Promise<unknown> = outcomePromise.catch((): undefined => undefined);
      throw error;
    }
    outcome = await outcomePromise;
  } finally {
    keyAsked = unwatch();
  }

  if (outcome.kind === 'already-active') {
    // The agent verified the password against the live session: claim it.
    debugLog('Login', `SessionAlreadyActive - ${outcome.message}`);
    const { serverAddress } = await labelFor(outcome.cid);
    await ctx.redirect({ cid: outcome.cid, username: outcome.username || username.trim(), server_address: serverAddress });
    return { kind: 'redirected' };
  }
  if (outcome.kind === 'failed') {
    if (outcome.reasonCode !== null || isRefusedDevice(outcome.message)) throw connectRefusal(outcome, username);
    if (!isConnectAlreadyInProgress(outcome.message)) throw new Error(outcome.message);
    if (outcome.cid && outcome.cid !== 0n) {
      const { serverAddress } = await labelFor(outcome.cid);
      await ctx.redirect({ cid: outcome.cid, username: username.trim(), server_address: serverAddress });
      return { kind: 'redirected' };
    }
    let sessions: SessionInformation[];
    try { sessions = await connectionManager.getActiveSessions(); } catch { throw new Error(outcome.message); }
    const match: SessionInformation | undefined = sessions.find(s => s.username === username.trim());
    if (match?.cid === undefined) throw new Error(outcome.message);
    await ctx.redirect({ cid: match.cid, username: match.username ?? username.trim(), server_address: match.server_address });
    return { kind: 'redirected' };
  }

  const cid: bigint = outcome.cid;
  const { serverAddress } = await activateSession(cid, username, chosenSettings, storedSession);
  // Not awaited: the sign-in is done, and an agent slow to answer must not hold it up.
  if (factors.password) { const _earning: Promise<void> = earnOpenerToken(browserAttach, cid, factors.password); }
  // The agent hosts the account's messaging: nothing in this window can fail to start it.
  return { kind: 'signed-in', cid, messagingReady: true, serverAddress, keyAsked };
}
