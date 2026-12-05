/**
 * What the workspace loader shows, and whether it gives up for /connect -- decided
 * here, from what the loader knows, so the rules can be read and tested apart from
 * the effects that carry them out.
 *
 * `reconnectingTo` is the agent's own report that it is bringing this session's
 * server link back (server-reconnect.ts). While it stands, neither "no connection"
 * nor "no data yet" is a reason to leave: /connect cannot help a session the agent
 * is already restoring, and the data comes once the link does. And while it stands, a tree
 * kept on this device (`keptTree`) lets the workspace open, labelled as offline, rather than
 * hold every document behind the spinner until the server answers.
 *
 * Under managed links the protocol heals the link without a re-dial, and the agent reports only
 * its retries (`retries`). The link is down for either (lib/reconnect/server-link.ts), so a heal
 * is a wait like a re-dial: "Reconnecting to the server…" with the attempt and the next try, never
 * the timeout page, which a heal used to reach while the strip above it said "Reconnecting".
 */
import { reconnectingMessage } from '@/lib/reconnect/server-reconnect';
import { linkRetry, serverLinkState } from '@/lib/reconnect/server-link';
import type { RetryProgress, RetryState } from '@/lib/reconnect/retry-progress';
import type { OutageKind } from '@/lib/reconnect/outage';

/** Here, not with the rest of encryption at rest's words (at-rest-copy.ts): the loader is on the landing path. */
export const LOCKED_TREE_NOTICE: string = 'The workspace tree kept on this device is locked, so the workspace opens once the server answers.';

export interface LoaderInputs {
  isLoading: boolean;
  isAutoClaiming: boolean;
  loadingTimeout: boolean;
  hasConnection: boolean | null;
  workspaceDataTimeout: boolean;
  heldElsewhere: boolean;
  reconnectingTo: string | null;
  /** This session's link retries (lib/reconnect/retry-progress.ts). */
  retries: RetryState;
  /** A last-known tree is kept on this device for this session's account. */
  keptTree: boolean;
  /** One is kept, sealed, and cannot be opened here. */
  keptTreeLocked: boolean;
  /** The server refused this account the workspace (lib/membership-refusal.ts): no wait ends that. */
  refused: boolean;
  /** The outage this tab is showing for its session's server link (lib/reconnect/outage.ts). */
  outage: OutageKind | null;
}

export type LoaderView =
  | { kind: 'ready' }
  | { kind: 'held-elsewhere' }
  | { kind: 'refused' }
  | { kind: 'unavailable'; outage: OutageKind }
  | { kind: 'spinner'; message: string; showConnectButton: boolean; retry: RetryProgress | null };

/** Said while a managed link heals, which names no server. */
export const HEALING_MESSAGE: string = 'Reconnecting to the server…';

function linkDown(inputs: LoaderInputs): boolean {
  return serverLinkState(inputs.reconnectingTo !== null, inputs.retries) === 'down';
}

export function shouldLeaveForConnect(inputs: LoaderInputs): boolean {
  return inputs.loadingTimeout
    && !inputs.hasConnection
    && inputs.isLoading
    && !inputs.isAutoClaiming
    && !inputs.heldElsewhere
    && !linkDown(inputs)
    && inputs.outage === null;
}

function spinnerMessage(inputs: LoaderInputs): string {
  if (inputs.isAutoClaiming) return 'Connecting to session...';
  if (linkDown(inputs)) {
    const waiting: string = inputs.reconnectingTo === null ? HEALING_MESSAGE : reconnectingMessage(inputs.reconnectingTo);
    return inputs.keptTreeLocked ? `${waiting} ${LOCKED_TREE_NOTICE}` : waiting;
  }
  if (inputs.workspaceDataTimeout) return 'Workspace data is taking longer than expected...';
  if (inputs.loadingTimeout) return 'Checking connection...';
  return 'Loading workspace...';
}

export function loaderView(inputs: LoaderInputs): LoaderView {
  if (inputs.refused) return { kind: 'refused' };
  if (inputs.isLoading && inputs.heldElsewhere) return { kind: 'held-elsewhere' };
  // The service's failure is the whole page: neither a workspace under a strip nor a spinner.
  if (inputs.outage !== null) return { kind: 'unavailable', outage: inputs.outage };
  if (!inputs.isLoading && !inputs.isAutoClaiming) return { kind: 'ready' };
  const waitingOnTheAgent: boolean = linkDown(inputs);
  if (waitingOnTheAgent && inputs.keptTree && !inputs.isAutoClaiming) return { kind: 'ready' };
  // Connected, and the workspace never came: it said "taking longer than expected" for ever.
  if (inputs.workspaceDataTimeout && !waitingOnTheAgent && !inputs.isAutoClaiming) return { kind: 'unavailable', outage: 'workspace-timeout' };
  return {
    kind: 'spinner',
    message: spinnerMessage(inputs),
    showConnectButton: !waitingOnTheAgent
      && ((inputs.loadingTimeout && !inputs.isAutoClaiming) || inputs.workspaceDataTimeout),
    retry: waitingOnTheAgent ? linkRetry(inputs.retries) : null,
  };
}
