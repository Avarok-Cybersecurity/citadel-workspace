/**
 * Whether this tab's session has its link to the workspace server, from the two ways the agent
 * says it has not: a re-dial it announces (`ServerConnectionLost`, server-reconnect.ts) and the
 * numbered retries of a managed link (`ServerLink`, `ServerSignIn`; retry-progress.ts). Under
 * managed links an outage arrives only as the retries, so a reader of the first alone saw the
 * link up for the whole outage, and a document said "Saving…" while the strip said
 * "Reconnecting". The network watch's retries say nothing about the link.
 */
import type { LinkState } from '@/lib/host-ports/link-state';
import { readAgentReconnectEvent, type AgentReconnectEvent } from '@/types/agent-reconnect';
import { reconnectingTo } from './server-reconnect';
import { applyRetryNotice, readRetryNotice, retryProgress, type RetryNotice, type RetryProgress, type RetryState } from './retry-progress';

/** The retry that has the link down, the sign-in's before the link's; null when neither is retried. */
export function linkRetry(retries: RetryState): RetryProgress | null {
  return retries.ServerSignIn ?? retries.ServerLink;
}

export function serverLinkState(redialing: boolean, retries: RetryState): LinkState {
  return redialing || linkRetry(retries) !== null ? 'down' : 'up';
}

/** As the tab shows it now (ServerReconnectWatcher keeps both stores for this tab's session). */
export function shownServerLink(): LinkState {
  return serverLinkState(reconnectingTo.get() !== null, retryProgress.get());
}

/** For `useSyncExternalStore` with `shownServerLink`: hears a change to either store. */
export function subscribeServerLink(listener: () => void): () => void {
  const stopRedial: () => void = reconnectingTo.subscribe(listener);
  const stopRetries: () => void = retryProgress.subscribe(listener);
  return (): void => { stopRedial(); stopRetries(); };
}

/**
 * Folds `cid`'s link notices from the wire, starting from `initial`; `report` hears each change.
 * Synchronous, so it does not wait on the stores' watcher, which may not be mounted.
 */
export function followServerLink(
  cid: bigint,
  initial: { redialing: boolean; retries: RetryState },
  now: () => number,
  report: (state: LinkState) => void,
): (message: unknown) => void {
  let redialing: boolean = initial.redialing;
  let retries: RetryState = initial.retries;
  let state: LinkState = serverLinkState(redialing, retries);
  return (message: unknown): void => {
    const event: AgentReconnectEvent | null = readAgentReconnectEvent(message);
    const notice: RetryNotice | null = event === null ? readRetryNotice(message) : null;
    if (event !== null && event.cid === cid) redialing = event.kind !== 'reconnected';
    else if (notice !== null && notice.cid === cid) retries = applyRetryNotice(retries, notice, now());
    else return;
    const next: LinkState = serverLinkState(redialing, retries);
    if (next === state) return;
    state = next;
    report(next);
  };
}

