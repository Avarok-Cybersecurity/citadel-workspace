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
 */
import type { ActiveSessionsResult } from './queries';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';
import type { SignedOutSession } from 'citadel-workspace-client-ts';
import type { KEPT_SESSION_RETRY } from '@/lib/sessions/expected-session';
import { agentLacksSession } from '@/lib/sessions/agent-holds-session';
import { calculateBackoffDelay } from '@/lib/utils/retry-utils';

export interface SessionLostDeps {
  onAgentSocket(handler: (state: AgentSocketState) => void): () => void;
  currentCid(): Promise<bigint | null>;
  activeSessions(): Promise<ActiveSessionsResult>;
  wait(ms: number): Promise<void>;
  /** Whether the agent may still be signing its kept sessions in: the in-page one. */
  comesBack(): boolean;
  comeBackRetry: typeof KEPT_SESSION_RETRY;
  /** Signs this tab's account back in with this device's own key, where it has one (the in-page agent only). */
  returnWithOwnKey(cid: bigint): Promise<void>;
  notifySessionLost(): void;
}

export function watchForSessionLostWithAgent(deps: SessionLostDeps, graceMs: number): () => void {
  let cidAtLoss: Promise<bigint | null> | null = null;

  return deps.onAgentSocket(({ up }: AgentSocketState): void => {
    if (!up) {
      cidAtLoss ??= deps.currentCid();
      return;
    }
    const lost: Promise<bigint | null> | null = cidAtLoss;
    cidAtLoss = null;
    if (!lost) return;
    void (async (): Promise<void> => {
      const cid: bigint | null = await lost;
      if (cid === null) return;
      await deps.wait(graceMs);
      for (let tries: number = 1; ; tries++) {
        const result: ActiveSessionsResult = await deps.activeSessions();
        if (!agentLacksSession(cid, result)) return;
        const signedOut: boolean = result.signedOut.some((s: SignedOutSession) => s.cid === cid);
        if (signedOut || !deps.comesBack() || tries >= deps.comeBackRetry.maxAttempts) return deps.notifySessionLost();
        // The grace has passed, so a kept session is not on its way any more.
        if (tries === 1) await deps.returnWithOwnKey(cid);
        await deps.wait(calculateBackoffDelay(tries - 1, deps.comeBackRetry));
      }
    })();
  });
}
