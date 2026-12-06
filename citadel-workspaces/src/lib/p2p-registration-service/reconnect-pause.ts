/**
 * The peer poll waits out a reconnect. While the agent re-dials the workspace server for this
 * tab's session (`ServerConnectionLost`, `reconnecting: true`) a round can only fail or time
 * out; it resumes, with a round at once, on `ServerReconnected`. A loss the agent has given
 * up on (`reconnecting: false`) does not pause: that session is ending, and its
 * DisconnectNotification stops the poll.
 *
 * Under managed links the protocol heals the link itself and the agent says so only as retries
 * (lib/reconnect/server-link.ts): the poll waits while they leave the link down, the same way.
 */
import { readAgentReconnectEvent, type AgentReconnectEvent } from '@/types/agent-reconnect';
import { applyRetryNotice, NO_RETRIES, readRetryNotice, type RetryNotice, type RetryState } from '@/lib/reconnect/retry-progress';
import { serverLinkState } from '@/lib/reconnect/server-link';
import type { PeerPoll } from './peer-poll';

export type PollGate = 'pause' | 'resume' | null;

/** What a message means for the poll of session `ownCid`: nothing, unless it names that session. */
export function pollGateFor(event: AgentReconnectEvent | null, ownCid: bigint | null): PollGate {
  if (event === null || ownCid === null || event.cid !== ownCid) return null;
  if (event.kind === 'lost') return event.reconnecting ? 'pause' : null;
  return event.kind === 'reconnected' ? 'resume' : null;
}

/** Each poll's session's link retries, folded from the notices it has been shown. */
const retriesOf: WeakMap<PeerPoll, RetryState> = new WeakMap<PeerPoll, RetryState>();

/** What a retry notice means for `poll` of session `ownCid`: a gate only when the link changes. */
function retryGateFor(poll: PeerPoll, notice: RetryNotice, ownCid: bigint | null): PollGate {
  if (ownCid === null || notice.cid !== ownCid) return null;
  const before: RetryState = retriesOf.get(poll) ?? NO_RETRIES;
  // The clock times only the countdown, which no gate reads.
  const after: RetryState = applyRetryNotice(before, notice, 0);
  retriesOf.set(poll, after);
  if (serverLinkState(false, before) === serverLinkState(false, after)) return null;
  return serverLinkState(false, after) === 'down' ? 'pause' : 'resume';
}

/** Reads `message` and, only if it is a reconnect or retry notification, asks which session this tab is. */
export async function followReconnect(poll: PeerPoll, message: unknown, currentCid: () => Promise<bigint | null>): Promise<void> {
  const event: AgentReconnectEvent | null = readAgentReconnectEvent(message);
  const notice: RetryNotice | null = event === null ? readRetryNotice(message) : null;
  if (event === null && notice === null) return;
  const ownCid: bigint | null = await currentCid();
  const gate: PollGate = notice === null ? pollGateFor(event, ownCid) : retryGateFor(poll, notice, ownCid);
  if (gate === 'pause') {
    poll.pause();
  } else if (gate === 'resume') {
    poll.resume();
    void poll.runNow();
  }
}
