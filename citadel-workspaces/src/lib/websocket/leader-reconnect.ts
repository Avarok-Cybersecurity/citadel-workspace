/**
 * The leader re-opening its socket on its own after losing it.
 *
 * Something has to. Before, the client library's own reconnect did, on a timer
 * of its own, and it is off now (it was one half of the reconnect storm; see
 * initialization.ts). Without a replacement the only re-opens left were side
 * effects: a request's `init()`, or the retry dialog's countdown. An idle or
 * backgrounded leader, or one whose dialog had been dismissed, therefore never
 * reconnected after the agent restarted -- and its followers, which proxy
 * everything through it, sat on a dead connection looking healthy.
 *
 * One timer, due when the backoff's window closes. A refused or failed attempt
 * schedules the next; a connection, or losing leadership, cancels it. The
 * network coming back is announced, so it is not waited out: while a re-open is
 * wanted, 'online' attempts at once (the backoff's window reopened for it) and
 * the timer stays the fallback for everything no event announces.
 *
 * Each loss and each connection is also reported to every tab, because the
 * followers are the tabs this outage is invisible to (agent-socket-state.ts).
 */
import type { ReconnectBackoff } from './reconnect-backoff';
import { networkOnline, type BooleanSignal } from '../browser-signals';
import { instanceChannel } from '../multi-instance';
import { applyAgentSocketState } from '../multi-instance/agent-socket-state';
import { agentRestartUnderway } from '../agent-update/restart-phase';

/**
 * How often to try while an update this page started restarts the agent (restart-phase.ts): the new
 * agent is expected within moments, so the page is back within this of it answering, rather than
 * after a backoff grown to 30 s. The backoff resumes once the restart has ended either way.
 */
export const RESTART_RETRY_MS: number = 1_500;

/** Apply here and tell the followers. */
export function broadcastAgentSocketState(up: boolean): void {
  applyAgentSocketState({ up });
  instanceChannel.send({ type: 'agent-socket', targetInstanceId: '*', payload: { up } });
}

export interface LeaderReconnectDeps {
  backoff: ReconnectBackoff;
  /** Whether a re-open is still wanted: this tab leads and holds no client. */
  wanted: () => boolean;
  /** Open the socket the way any caller does, through the service's init. */
  reopen: () => Promise<unknown>;
  report: (up: boolean) => void;
  /** Whether an update this page started is restarting the agent: retry every RESTART_RETRY_MS. */
  restarting: () => boolean;
  /** Whether the device is online, and each change (browser-signals.ts). */
  network: BooleanSignal;
}

export class LeaderReconnect {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unlistenNetwork: (() => void) | null = null;

  constructor(private readonly deps: LeaderReconnectDeps) {}

  /** The socket is up: stop retrying, and say so. */
  connected(): void {
    this.cancel();
    this.deps.report(true);
  }

  /** The socket is gone, or an attempt at one failed: retry when the window closes. */
  lost(): void {
    this.deps.report(false);
    this.unlistenNetwork ??= this.deps.network.subscribe((): void => this.networkChanged());
    this.schedule();
  }

  private networkChanged(): void {
    if (!this.deps.network.read() || !this.deps.wanted()) return;
    this.clearTimer();
    this.deps.backoff.startOver();
    void this.attempt();
  }

  /** An attempt that waits for no pause: a person asked for it. */
  async now(): Promise<void> {
    if (!this.deps.wanted()) return;
    this.clearTimer();
    this.deps.backoff.startOver();
    await this.attempt();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    const restarting: boolean = this.deps.restarting();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.deps.wanted()) return;
      // The window the backoff grew is opened for this attempt, as for a press (now()).
      if (restarting && this.deps.restarting()) this.deps.backoff.startOver();
      void this.attempt();
    }, restarting ? RESTART_RETRY_MS : this.deps.backoff.delayBeforeNextAttempt());
  }

  private async attempt(): Promise<void> {
    await this.deps.reopen().catch(() => { this.schedule(); });
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  cancel(): void {
    this.clearTimer();
    this.unlistenNetwork?.();
    this.unlistenNetwork = null;
  }
}

/** The leader's reconnect on this page: it reports to every tab and hears the browser's network. */
export function leaderReconnectOnThisPage(deps: Omit<LeaderReconnectDeps, 'report' | 'network' | 'restarting'>): LeaderReconnect {
  return new LeaderReconnect({ ...deps, report: broadcastAgentSocketState, network: networkOnline(window), restarting: agentRestartUnderway });
}
