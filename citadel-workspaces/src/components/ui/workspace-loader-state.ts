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
 */
import { reconnectingMessage } from '@/lib/reconnect/server-reconnect';
import type { OutageKind } from '@/lib/reconnect/outage';

/** Here, not with the rest of encryption at rest's words (at-rest-copy.ts): the loader is on the landing path. */
export const LOCKED_TREE_NOTICE: string = 'The workspace tree kept on this device is locked, so the workspace opens once the server answers.';

export interface LoaderInputs {
  isLoading: boolean;
  /** The workspace itself has been read; its rooms and messages may not have been. */
  hasWorkspace: boolean;
  isAutoClaiming: boolean;
  loadingTimeout: boolean;
  hasConnection: boolean | null;
  workspaceDataTimeout: boolean;
  heldElsewhere: boolean;
  reconnectingTo: string | null;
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
  | { kind: 'spinner'; message: string; progress: number; showConnectButton: boolean };

/**
 * Whether the loader has nothing to show yet. A read of the workspace or its nodes again
 * (postAuthSetup runs on every claim, attach and server reconnect) for the session whose workspace
 * is already on screen is a refresh: it is shown inside the workspace, where the tree has its own
 * spinner, and never takes the workspace off the screen. Unmounting it closed whatever was open:
 * a menu, a dialog, a running app. Another session's read (a switch) still starts from the spinner.
 */
export function stillLoading(s: { hasWorkspace: boolean; reading: boolean; shownForThisSession: boolean }): boolean {
  return !s.hasWorkspace || (s.reading && !s.shownForThisSession);
}

export function shouldLeaveForConnect(inputs: LoaderInputs): boolean {
  return inputs.loadingTimeout
    && !inputs.hasConnection
    && inputs.isLoading
    && !inputs.isAutoClaiming
    && !inputs.heldElsewhere
    && inputs.reconnectingTo === null
    && inputs.outage === null;
}

function spinnerMessage(inputs: LoaderInputs): string {
  if (inputs.isAutoClaiming) return 'Opening your workspace…';
  if (inputs.reconnectingTo !== null) return inputs.keptTreeLocked ? `${reconnectingMessage(inputs.reconnectingTo)} ${LOCKED_TREE_NOTICE}` : reconnectingMessage(inputs.reconnectingTo);
  if (inputs.workspaceDataTimeout) return 'Workspace data is taking longer than expected...';
  if (inputs.loadingTimeout) return 'Checking connection...';
  if (inputs.hasWorkspace) return 'Loading spaces and messages…';
  return inputs.hasConnection === true ? 'Opening your workspace…' : 'Reaching your agent…';
}

/** The way into a workspace: Citadel starts, reaches the agent, signs in, opens the workspace, reads its rooms and messages. */
const STEPS_IN: number = 5;

/** What of that way is known to be finished. A claim reaches the agent and signs in as one, so neither counts until it is over. */
function progressIn(inputs: LoaderInputs): number {
  const signedIn: boolean = inputs.hasConnection === true && !inputs.isAutoClaiming && inputs.reconnectingTo === null;
  return (signedIn ? (inputs.hasWorkspace ? 4 : 3) : 1) / STEPS_IN;
}

export function loaderView(inputs: LoaderInputs): LoaderView {
  if (inputs.refused) return { kind: 'refused' };
  if (inputs.isLoading && inputs.heldElsewhere) return { kind: 'held-elsewhere' };
  // The service's failure is the whole page: neither a workspace under a strip nor a spinner.
  if (inputs.outage !== null) return { kind: 'unavailable', outage: inputs.outage };
  if (!inputs.isLoading && !inputs.isAutoClaiming) return { kind: 'ready' };
  if (inputs.reconnectingTo !== null && inputs.keptTree && !inputs.isAutoClaiming) return { kind: 'ready' };
  const waitingOnTheAgent: boolean = inputs.reconnectingTo !== null;
  // Connected, and the workspace never came: it said "taking longer than expected" for ever.
  if (inputs.workspaceDataTimeout && !waitingOnTheAgent && !inputs.isAutoClaiming) return { kind: 'unavailable', outage: 'workspace-timeout' };
  return {
    kind: 'spinner',
    message: spinnerMessage(inputs),
    progress: progressIn(inputs),
    showConnectButton: !waitingOnTheAgent
      && ((inputs.loadingTimeout && !inputs.isAutoClaiming) || inputs.workspaceDataTimeout),
  };
}
