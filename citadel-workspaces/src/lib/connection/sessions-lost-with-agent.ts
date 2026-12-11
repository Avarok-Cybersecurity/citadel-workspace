/**
 * Noticing that the agent came back without this tab's session.
 *
 * The agent holds sessions in memory. When it restarts, the socket reconnects
 * and the retry dialog closes, but the session the tab is showing no longer
 * exists: every request for it is refused, and nothing on screen says why.
 *
 * Driven by the leader's socket state as every tab sees it
 * (multi-instance/agent-socket-state.ts), not by this tab's own socket events:
 * a follower has no socket, and it is usually the tab on screen.
 *
 * After a reconnect that follows a lost socket, wait `graceMs` (so an automatic
 * sign-in with saved credentials can land first), ask the agent which sessions
 * it holds, and report when this tab's is not among them. A failed query is
 * not an answer and reports nothing. The in-page agent signs its kept sessions in again after it
 * starts, so there the question is asked again (`comeBackRetry`) before anything is reported,
 * unless the agent says the server signed the account out.
 *
 * A request refused because the agent holds no session for it asks the same question, once at a
 * time: the session can end with no restart, and a refusal alone does not say that it has.
 */
import type { ActiveSessionsResult } from './queries';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';
import type { SignedOutSession } from 'citadel-workspace-client-ts';
import type { KEPT_SESSION_RETRY } from '@/lib/sessions/expected-session';
import { agentLacksSession } from '@/lib/sessions/agent-holds-session';
import { calculateBackoffDelay } from '@/lib/utils/retry-utils';

export interface SessionLostDeps {
  onAgentSocket(handler: (state: AgentSocketState) => void): () => void;
  /** The agent refused a request for want of this account's session (p2p/send-failure.ts). */
  onSessionRefused(handler: (cid: bigint) => void): () => void;
  currentCid(): Promise<bigint | null>;
  activeSessions(): Promise<ActiveSessionsResult>;
  wait(ms: number): Promise<void>;
  /** Whether the agent may still be signing its kept sessions in: the in-page one. */
  comesBack(): boolean;
  comeBackRetry: typeof KEPT_SESSION_RETRY;
  notifySessionLost(): void;
}

export function watchForSessionLostWithAgent(deps: SessionLostDeps, graceMs: number): () => void {
  let cidAtLoss: Promise<bigint | null> | null = null;
  /** The account being asked about, or already reported. */
  let asking: bigint | null = null;

  const askFor = async (cid: bigint): Promise<void> => {
    if (asking === cid) return;
    asking = cid;
    if (await isLost(deps, cid, graceMs)) deps.notifySessionLost();
    else asking = null;
  };

  const offSocket: () => void = deps.onAgentSocket(({ up }: AgentSocketState): void => {
    if (!up) {
      cidAtLoss ??= deps.currentCid();
      return;
    }
    const lost: Promise<bigint | null> | null = cidAtLoss;
    cidAtLoss = null;
    if (!lost) return;
    void lost.then((cid: bigint | null): Promise<void> | undefined => (cid === null ? undefined : askFor(cid)));
  });
  const offRefused: () => void = deps.onSessionRefused((cid: bigint): void => {
    void deps.currentCid().then((current: bigint | null): Promise<void> | undefined => (current === cid ? askFor(cid) : undefined));
  });
  return (): void => { offSocket(); offRefused(); };
}

async function isLost(deps: SessionLostDeps, cid: bigint, graceMs: number): Promise<boolean> {
  await deps.wait(graceMs);
  for (let tries: number = 1; ; tries++) {
    const result: ActiveSessionsResult = await deps.activeSessions();
    if (!agentLacksSession(cid, result)) return false;
    const signedOut: boolean = result.signedOut.some((s: SignedOutSession) => s.cid === cid);
    if (signedOut || !deps.comesBack() || tries >= deps.comeBackRetry.maxAttempts) return true;
    await deps.wait(calculateBackoffDelay(tries - 1, deps.comeBackRetry));
  }
}
