/**
 * When this tab's in-page agent is refused because another tab's agent holds the browser store
 * (`AgentStoreHeldError`: one agent per store), this tab stops leading and follows that tab,
 * which reaches the agent for it. Its readiness says so (`following`), so a control waiting on
 * it is released and the notice shows, rather than a failure or a wait for ever.
 *
 * Pure over its IO (SBIO); websocket/initialization.ts hands in the page's.
 */
import { AgentStoreHeldError } from 'citadel-internal-service-wasm-client/agent-errors';
import type { TransportReadinessSource } from './transport-readiness';

export interface FollowTheHolderIO {
  /** Gives this tab's leadership up, so the tab whose agent holds the store leads. */
  relinquish(): void;
  readonly readiness: TransportReadinessSource;
}

/** The library's client rethrows this refusal as it is (InternalServiceWasmClient.init). */
export function isStoreHeld(error: unknown): boolean {
  return error instanceof AgentStoreHeldError;
}

/** True, having handed this tab to the holder, when `error` is the store being held. */
export function followedTheHoldingTab(error: unknown, io: FollowTheHolderIO): boolean {
  if (!isStoreHeld(error)) return false;
  // Leadership first: waiters released by `following` re-check it and go to the leader.
  io.relinquish();
  io.readiness.following();
  return true;
}
