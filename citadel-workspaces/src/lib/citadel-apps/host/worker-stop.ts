/** When an app is asked whether it can stop: once nothing it waits on is pending, or its time for that is up. */
import type { DispatchClock } from './dispatch';

export interface StopAsk {
  /** The page asked; the app is, `afterMs` from now at the latest. */
  readonly asked: (afterMs: number) => void;
  /** Something the app waited on came. */
  readonly check: () => void;
}

export function stopAsk(clock: DispatchClock, quiet: () => boolean, ask: () => void): StopAsk {
  let waiting: boolean = false;
  const now = (): void => {
    if (!waiting) return;
    waiting = false;
    ask();
  };
  const check = (): void => { if (quiet()) now(); };
  return { asked: (afterMs: number): void => { waiting = true; clock.after(afterMs, now); check(); }, check };
}
