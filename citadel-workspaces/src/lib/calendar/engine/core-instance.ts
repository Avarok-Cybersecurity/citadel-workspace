/**
 * Whether the Calendar's core instance can still be trusted. A trap (a Rust panic is a wasm trap)
 * leaves the instance mid-call, its stack and heap as the trap found them, so no later call on it
 * can be believed: the call edge (call.ts) marks it poisoned, and the next load
 * (load-calendar-wasm.ts), which Reload app's remount runs, swaps in a fresh instance of the same
 * compiled module (the glue's `__wbg_reset_state`). The glue then holds nothing of the old one,
 * and an engine made over it is refused (STALE_CORE) instead of running on the new one.
 */

/** The glue's refusal of an object made over an instance it has since replaced. */
export const STALE_CORE: string = 'Invalid stale object from previous Wasm instance';

export interface ResettableCore {
  __wbg_reset_state(): void;
}

let poisoned: boolean = false;

/** The core trapped: the next load replaces its instance. */
export function markCorePoisoned(): void {
  poisoned = true;
}

/** `glue`, on a fresh instance if the one it had trapped. */
export function healthyCore<G extends ResettableCore>(glue: G): G {
  if (poisoned) {
    glue.__wbg_reset_state();
    poisoned = false;
  }
  return glue;
}
