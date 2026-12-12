/**
 * Holds a source of frames to a frame rate.
 *
 * Pure. `due` is kept on the rate's own grid rather than measured from the last frame, so a source
 * a little faster than the rate is thinned evenly instead of being halved.
 */
export class FramePacer {
  private due: number = -Infinity;

  constructor(private readonly intervalMs: number) {}

  /** Whether a frame at `nowMs` is wanted. */
  accept(nowMs: number): boolean {
    if (nowMs < this.due) return false;
    const next: number = this.due + this.intervalMs;
    this.due = next > nowMs ? next : nowMs + this.intervalMs;
    return true;
  }
}
