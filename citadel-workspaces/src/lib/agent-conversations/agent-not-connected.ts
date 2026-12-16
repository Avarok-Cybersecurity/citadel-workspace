/**
 * "The agent is not connected": what a question about the agent's offers comes to when the
 * leader has no socket to have been told on.
 *
 * The leader's answer comes from its own socket's declaration (capabilities.ts). With no socket
 * that will declare -- the agent restarted and this leader has not reopened yet, or will not
 * (a superseded build) -- the question waited for good. A follower's copy of it, proxied, was
 * never acked, so the follower saw "Max retries (3) exceeded"; and while it ran, the leader
 * counted as busy, which held up its handover to a newer tab (2026-12-16). Now the wait ends at
 * LEADER_DECLARATION_WAIT_MS with this error, the follower is told the same in so many words,
 * and the next question is asked afresh.
 */
import { TIMEOUT } from '../timeout-constants';
import type { AckResult } from '../multi-instance/outbound-queue-types';

/** Marks the follower's answer (AckResult.data) as this, rather than any other failure. */
export const AGENT_NOT_CONNECTED: 'agent-not-connected' = 'agent-not-connected';

/**
 * A follower waits this long for the leader's ack before it re-sends (outbound-queue.ts), so the
 * leader answers within it: an answer later than that is one the follower has stopped waiting for.
 */
export const LEADER_DECLARATION_WAIT_MS: number = TIMEOUT.SERVER_REQUEST_MS;

export class AgentNotConnectedError extends Error {
  readonly code: typeof AGENT_NOT_CONNECTED = AGENT_NOT_CONNECTED;

  constructor() {
    super('Your Citadel agent is not connected, so it could not say what it offers. It is asked again once it reconnects.');
    this.name = 'AgentNotConnectedError';
  }
}

/**
 * `declaration`, or AgentNotConnectedError once `ms` has passed without it. `withdraw` takes the
 * waiter back out, so a socket that declares later does not wake a question already answered.
 */
export function untilDeclaredWithin<T>(declaration: Promise<T>, ms: number, withdraw: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => { withdraw(); reject(new AgentNotConnectedError()); }, ms);
    declaration.then(
      (value: T): void => { clearTimeout(timer); resolve(value); },
      (error: unknown): void => { clearTimeout(timer); reject(error); },
    );
  });
}

/** What the follower makes of the leader's error ack for its capabilities question. */
export function capabilitiesAckError(result: AckResult): Error {
  const data: unknown = result.data;
  const code: unknown = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).code : undefined;
  if (code === AGENT_NOT_CONNECTED) return new AgentNotConnectedError();
  return new Error(`The leader could not say what the agent hosts: ${result.error ?? 'no reason given'}`);
}
