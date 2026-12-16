import { TIMEOUT } from '@/lib/timeout-constants';
import type { WindowTimer } from '@/lib/page-timer';

/**
 * A leader that learns a newer build is open in another tab hands leadership over to it.
 *
 * It answers what it has already started, takes nothing new (the senders' outbound queues
 * re-send those requests to the next leader), and then gives leadership up, which makes the
 * other tabs re-elect; this tab, being stale, does not stand. If the newer tab has closed in
 * the meantime there is nobody to hand over to, and it keeps leading.
 *
 * It waits for what it started for HANDOVER_GRACE_MS at most. Unbounded, a request that never
 * finishes (a capabilities question to a leader whose agent socket is gone waits for a
 * declaration that never comes) kept the handover pending for ever: this tab went on
 * heartbeating, so the newer tab followed it, and every request the newer tab sent was dropped
 * without an ack until its queue gave up -- "Max retries (3) exceeded" on a tab that could
 * never lead (2026-12-16).
 */

/**
 * As long as a follower waits for an ack before it re-sends (outbound-queue.ts): a request still
 * running after that has been given up on by its sender, and holding leadership for it only
 * strands the newer tab.
 */
export const HANDOVER_GRACE_MS: number = TIMEOUT.SERVER_REQUEST_MS;

export interface HandoverIO {
  isLeading: () => boolean;
  /** Whether requests this leader started are still running. */
  busy: () => boolean;
  newerTabIsOpen: () => boolean;
  relinquish: () => void;
  timer: WindowTimer;
  graceMs: number;
}

export class StaleLeaderHandover {
  private requested: boolean = false;
  private cancelGrace: (() => void) | null = null;

  constructor(private readonly io: HandoverIO) {}

  /** True from the request until leadership is given up: start nothing new. */
  get pending(): boolean {
    return this.requested;
  }

  request(): void {
    if (!this.io.isLeading()) return;
    this.requested = true;
    this.cancelGrace ??= this.io.timer((): void => { this.cancelGrace = null; this.handOver(); }, this.io.graceMs);
    this.settle();
  }

  /** Called whenever a running request finishes. */
  settle(): void {
    if (!this.requested || this.io.busy()) return;
    this.handOver();
  }

  /** Leadership changed by some other path; nothing is left to hand over. */
  cancel(): void {
    this.requested = false;
    this.cancelGrace?.();
    this.cancelGrace = null;
  }

  private handOver(): void {
    if (!this.requested) return;
    this.cancel();
    if (this.io.newerTabIsOpen()) this.io.relinquish();
  }
}
