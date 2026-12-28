/**
 * Opening a session here too: joining it beside the window that holds it.
 *
 * `ClaimSession` and a password `Connect` MOVE a live session, and the window
 * it came from stops receiving. `AttachSession` (agent 0.8.6) adds this socket
 * to the session's subscribers instead, so both windows stay live. It always
 * needs a proof: what the account's sign-in asks for, once, then the token that
 * earns (join-token.ts), so a browser that has joined is not asked again while
 * the session lives.
 *
 * The agent may have to ask the account's server whether the proof is right, and
 * the server may ask for a security key, so a proof waits as a sign-in does, with
 * the key prompt shown here (challenge-watch.ts).
 */
import type { AttachProof, SessionRole } from 'citadel-internal-service-wasm-client';
import { requestResponse } from '../websocket/request-response';
import { TIMEOUT } from '../timeout-constants';
import { debugLog } from '../debug-config';
import { rememberJoin, recallJoin, forgetJoin, browserJoinTokens, inPageJoinTokens, type JoinTokenStorage } from './join-token';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { websocketService } from '../websocket-service';
import { extensionFor, watchKeyChallenges } from '../sign-in/challenge-watch';
import type { SignInFactors } from '../sign-in/types';
import { NOT_JOINED_COPY } from './not-joined-copy';

export type Send = (request: Record<string, unknown>, requestId: string) => Promise<void>;

export interface AttachDeps {
  send: Send;
  /** What the agent the page is on gave. */
  tokens: JoinTokenStorage;
  /** What its other agent gave: good here too where a hand-over brought the session. */
  tokensOfTheOther: JoinTokenStorage;
}

/** The agent's refusal of a stale token (connection_management_attach.rs TOKEN_REFUSED): drop it, ask for the password. */
const TOKEN_REFUSED: string = 'session token is not valid any more';

/** Longer than the agent waits for the server's answer (kernel/sign_in/proof.rs SERVER_ANSWER). */
const PROOF_TIMEOUT_MS: number = 30000;

/** How agents before 0.15.21 refuse a join (not-joined-copy.ts says why that is not a wrong password). */
const OLD_AGENT_REFUSAL: string = 'password does not match this session';
export { NOT_JOINED_COPY };

/** What proves a window may join: the sign-in form's factors, without the human check. */
export type JoinProof = Pick<SignInFactors, 'password' | 'securityKey'>;

function refusalText(error: unknown): string {
  const text: string = String(error ?? 'The agent refused to open this session here');
  return text.includes(OLD_AGENT_REFUSAL) ? NOT_JOINED_COPY : text;
}

function field(message: Record<string, unknown>, variant: string, requestId: string): Record<string, unknown> | undefined {
  const inner: unknown = ((message.Response as Record<string, unknown> | undefined) ?? message)[variant];
  if (typeof inner !== 'object' || inner === null) return undefined;
  return (inner as Record<string, unknown>).request_id === requestId ? (inner as Record<string, unknown>) : undefined;
}

async function attach(deps: AttachDeps, cid: bigint, requestId: string, proof: AttachProof, securityKey: boolean, timeoutMs: number): Promise<{ role: SessionRole; token: Uint8Array }> {
  return attached(deps, requestId, { AttachSession: { session_cid: cid, proof, security_key: securityKey } }, 'AttachSession', timeoutMs);
}

/** A session-management request the agent answers with `SessionAttached`: an attach, or a hold. */
async function attached(deps: AttachDeps, requestId: string, command: Record<string, unknown>, operationName: string, timeoutMs: number): Promise<{ role: SessionRole; token: Uint8Array }> {
  return requestResponse({
    request: { ConnectionManagement: { request_id: requestId, management_command: command } },
    requestId,
    sendRequest: (request: unknown, id?: string) => deps.send(request as Record<string, unknown>, id ?? requestId),
    timeoutMs,
    operationName,
    extendedBy: (m) => extensionFor(m, requestId, timeoutMs),
    matcher: {
      matchSuccess: (m) => {
        const a: Record<string, unknown> | undefined = field(m, 'SessionAttached', requestId);
        return a ? { role: a.role as SessionRole, token: (a.token as Uint8Array).slice() } : undefined;
      },
      matchFailure: (m) => {
        const f: Record<string, unknown> | undefined = field(m, 'ConnectionManagementFailure', requestId);
        return f ? refusalText(f.error) : undefined;
      },
    },
  });
}

/** Join with what the account signs in with, and remember that this browser did. A key alone sends no password. */
export async function joinWithProof(deps: AttachDeps, cid: bigint, proof: JoinProof): Promise<SessionRole> {
  const requestId: string = crypto.randomUUID();
  const password: AttachProof = { Password: new TextEncoder().encode(proof.password ?? '') };
  const unwatch: () => void = watchKeyChallenges(requestId);
  try {
    const joined: { role: SessionRole; token: Uint8Array } = await attach(deps, cid, requestId, password, proof.securityKey, PROOF_TIMEOUT_MS);
    await rememberJoin(deps.tokens, cid, joined.token);
    return joined.role;
  } finally {
    unwatch();
  }
}

/**
 * This window has `cid`: ask the agent to hold it for this browser's token (`HoldSession`). Once no
 * window has the session, the agent gives it to a connection presenting the token or to a sign-in,
 * and to no bare claim. The agent holds the session when the token is presented, and it is
 * presented once it is stored: a page closed before that left a session that is claimed, never one
 * only a sign-in opens. `false` when the agent does not: one from before the request refuses it.
 */
export async function holdSession(deps: AttachDeps, cid: bigint): Promise<boolean> {
  try {
    const held: { token: Uint8Array } = await attached(deps, crypto.randomUUID(), { HoldSession: { session_cid: cid } }, 'HoldSession', TIMEOUT.SESSION_MANAGEMENT_MS);
    await rememberJoin(deps.tokens, cid, held.token);
    await attach(deps, cid, crypto.randomUUID(), { Token: held.token }, false, TIMEOUT.SESSION_MANAGEMENT_MS);
    return true;
  } catch (error: unknown) {
    debugLog('HoldSession', `the agent does not hold ${cid} for a token`, error);
    return false;
  }
}

/**
 * After this window opened the account, earn its token: the agent holds the session for it
 * (`holdSession`), so a reload comes back with the token and nothing else takes the session. An
 * agent from before that gives a token for the `password` the session was opened with, as a join
 * would; no key is offered, so none is asked for. The sign-in has already succeeded: where the
 * agent says no, this window simply has no token.
 */
export async function earnOpenerToken(deps: AttachDeps, cid: bigint, password: string | null): Promise<void> {
  try {
    if ((await holdSession(deps, cid)) || !password) return;
    await joinWithProof(deps, cid, { password, securityKey: false });
  } catch (error: unknown) {
    debugLog('AttachSession', `no session token for ${cid}; moved away, this window will ask for the password`, error);
  }
}

/**
 * Join silently, with the token an earlier join earned. `false` when there is
 * none, or the agent no longer honours it (it restarted, or the session ended
 * and was opened again); the token is then forgotten and the caller asks. The
 * other agent's is tried after it, and kept: that agent may still honour it.
 */
export async function joinWithRememberedToken(deps: AttachDeps, cid: bigint): Promise<boolean> {
  if (await joinWith(deps, cid, deps.tokens)) return true;
  if (await joinWith(deps, cid, deps.tokensOfTheOther)) return true;
  await forgetJoin(deps.tokens, cid);
  return false;
}

async function joinWith(deps: AttachDeps, cid: bigint, from: JoinTokenStorage): Promise<boolean> {
  const token: Uint8Array | null = await recallJoin(from, cid);
  if (!token) return false;
  try {
    await attach(deps, cid, crypto.randomUUID(), { Token: token }, false, TIMEOUT.SESSION_MANAGEMENT_MS);
    return true;
  } catch (error: unknown) {
    if (!String(error).includes(TOKEN_REFUSED)) throw error;
    debugLog('AttachSession', `The agent no longer honours this browser's token for ${cid}; asking again`);
    return false;
  }
}

/** This browser's: requests on its agent socket, tokens sealed in its IndexedDB. */
export const browserAttach: AttachDeps = {
  send: (request: Record<string, unknown>): Promise<void> => websocketService.sendRequest(request),
  get tokens(): JoinTokenStorage { return agentMode.get() === 'worker' ? inPageJoinTokens : browserJoinTokens; },
  get tokensOfTheOther(): JoinTokenStorage { return agentMode.get() === 'worker' ? browserJoinTokens : inPageJoinTokens; },
};
