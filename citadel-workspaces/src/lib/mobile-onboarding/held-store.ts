/**
 * When this tab's in-page agent is refused because another tab's agent holds the browser store
 * (`AgentStoreHeldError`: one agent per store), this tab stops leading and follows that tab,
 * which reaches the agent for it. Its readiness says so (`following`), so a control waiting on
 * it is released and the notice shows, rather than a failure or a wait for ever.
 *
 * Pure over its IO (SBIO); websocket/initialization.ts hands in the page's.
 */
import { isAgentRefusal } from './agent-refusal';
import type { TransportReadinessSource } from './transport-readiness';

export interface FollowTheHolderIO {
  /** Gives this tab's leadership up, so the tab whose agent holds the store leads. */
  relinquish(): void;
  readonly readiness: TransportReadinessSource;
}

export function isStoreHeld(error: unknown): boolean {
  return isAgentRefusal(error, 'AgentStoreHeldError');
}

/** True, having handed this tab to the holder, when `error` is the store being held. */
export function followedTheHoldingTab(error: unknown, io: FollowTheHolderIO): boolean {
  if (!isStoreHeld(error)) return false;
  // Leadership first: waiters released by `following` re-check it and go to the leader.
  io.relinquish();
  io.readiness.following();
  return true;
}
