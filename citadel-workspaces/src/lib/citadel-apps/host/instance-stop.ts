/**
 * What an app answers when its window is closed: whether it can go with nothing lost, and what it
 * hands over when it cannot (`app_stop`). Asked once, before the close, within the part of the
 * install's close grace that is its own; what does not come by then did not come.
 */
import type { StopAnswer } from '../sdk/generated/StopAnswer';
import type { DispatchClock } from './dispatch';

export type StopRead =
  /** Nothing would be lost. */
  | { readonly kind: 'clean' }
  /** It cannot go as it is. `failed`: why it could not say, or hand over what it has. */
  | ({ readonly kind: 'left' } & Omit<StopAnswer, 'clean'>)
  /** The module has no `app_stop`. */
  | { readonly kind: 'absent' }
  | { readonly kind: 'late' }
  | { readonly kind: 'crashed' }
  /** It was not running: never started, or stopped before. */
  | { readonly kind: 'not-running' };

/** Of the close grace: when it is asked at the latest, and when its answer is not waited for any more. */
const ASKED_BY: number = 0.5;
const ANSWERED_BY: number = 0.75;

export const stopRead = (has: boolean, answer: StopAnswer | null): StopRead =>
  (!has ? { kind: 'absent' } : answer === null ? { kind: 'left', failed: 'its answer does not read', tooltip: '', kept: null } : answer.clean ? { kind: 'clean' } : { kind: 'left', failed: answer.failed, tooltip: answer.tooltip, kept: answer.kept });

export class PendingStop {
  readonly read: Promise<StopRead>;
  private resolve: ((read: StopRead) => void) | null = null;
  private readonly cancel: () => void;
  private readonly startedAt: number;

  constructor(private readonly clock: DispatchClock, private readonly graceMs: number) {
    this.startedAt = clock.now();
    this.read = new Promise<StopRead>((resolve: (r: StopRead) => void): void => { this.resolve = resolve; });
    this.cancel = clock.after(graceMs * ANSWERED_BY, (): void => this.end({ kind: 'late' }));
  }

  get askedBy(): number { return this.graceMs * ASKED_BY; }

  /** What is left of the grace for the close itself. */
  get left(): number { return Math.max(this.graceMs * (1 - ANSWERED_BY), this.graceMs - (this.clock.now() - this.startedAt)); }

  /** The first answer stands. */
  end(read: StopRead): void {
    this.cancel();
    const resolve: ((r: StopRead) => void) | null = this.resolve;
    this.resolve = null;
    resolve?.(read);
  }
}
