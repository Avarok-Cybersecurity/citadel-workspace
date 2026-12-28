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
 * unless the agent says the server signed the account out. The installed agent restarted gets the
 * browser's copy of its sessions back; nothing is reported until that has settled.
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
  /** A session was claimed or joined on this browser's socket, by whichever tab leads. */
  onSessionHere(handler: (cid: bigint) => void): () => void;
  currentCid(): Promise<bigint | null>;
  activeSessions(): Promise<ActiveSessionsResult>;
  wait(ms: number): Promise<void>;
  /** Whether the agent may still be signing its kept sessions in: the in-page one. */
  comesBack(): boolean;
  /**
   * Resolves once no kept session is on its way back to the installed agent (restarted, and given
   * the browser's copy: mobile-onboarding/hand-kept-sessions-back.ts), within its own bound.
   */
  keptSessionsReturned(): Promise<void>;
  comeBackRetry: typeof KEPT_SESSION_RETRY;
  /** Signs this tab's account back in with this device's own key, where it has one (the in-page agent only). */
  returnWithOwnKey(cid: bigint): Promise<void>;
  notifySessionLost(): void;
  /** The session announced lost is on this browser's socket again. */
  sessionIsBack(): void;
  /** The first screen is showing: each account's card says its own state and is its way back in. */
  onFirstScreen(): boolean;
}

export function watchForSessionLostWithAgent(deps: SessionLostDeps, graceMs: number): () => void {
  let cidAtLoss: Promise<bigint | null> | null = null;
  /** The account being asked about, or already reported. */
  let asking: bigint | null = null;
  let announced: bigint | null = null;

  const askFor = async (cid: bigint, shown: () => Promise<boolean>): Promise<void> => {
    if (asking === cid) return;
    asking = cid;
    if (!(await isLost(deps, cid, graceMs, shown))) {
      asking = null;
      return;
    }
    announced = cid;
    deps.notifySessionLost();
  };

  const offSocket: () => void = deps.onAgentSocket(({ up }: AgentSocketState): void => {
    if (!up) {
      asking = null;
      cidAtLoss ??= deps.currentCid();
      return;
    }
    const lost: Promise<bigint | null> | null = cidAtLoss;
    cidAtLoss = null;
    if (!lost) return;
    void lost.then((cid: bigint | null): Promise<void> | undefined => (cid === null ? undefined : askFor(cid, async (): Promise<boolean> => !deps.onFirstScreen())));
  });
  const offRefused: () => void = deps.onSessionRefused((cid: bigint): void => {
    // A refusal can come from signing out, so it counts only while the tab still shows the account.
    const shown = async (): Promise<boolean> => !deps.onFirstScreen() && (await deps.currentCid()) === cid;
    void shown().then((yes: boolean): Promise<void> | undefined => (yes ? askFor(cid, shown) : undefined));
  });
  const offHere: () => void = deps.onSessionHere((cid: bigint): void => {
    if (announced !== cid) return;
    announced = asking = null;
    deps.sessionIsBack();
  });
  return (): void => { offSocket(); offRefused(); offHere(); };
}

async function isLost(deps: SessionLostDeps, cid: bigint, graceMs: number, shown: () => Promise<boolean>): Promise<boolean> {
  await deps.wait(graceMs);
  // A restart, or the browser's copy being given back after one, is not a loss until it settles.
  await deps.keptSessionsReturned();
  for (let tries: number = 1; ; tries++) {
    const result: ActiveSessionsResult = await deps.activeSessions();
    if (!agentLacksSession(cid, result) || !(await shown())) return false;
    const signedOut: boolean = result.signedOut.some((s: SignedOutSession) => s.cid === cid);
    if (signedOut || !deps.comesBack() || tries >= deps.comeBackRetry.maxAttempts) return true;
    // The grace has passed, so a kept session is not on its way any more.
    if (tries === 1) await deps.returnWithOwnKey(cid);
    await deps.wait(calculateBackoffDelay(tries - 1, deps.comeBackRetry));
  }
}
