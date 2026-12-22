/**
 * browser-lifecycle.ts, loaded when first used: the workspace's open and a sign-out are the only
 * callers, and neither is on the landing page's critical path, so the reconcile and its listener
 * are not either (bundle-budget/2026-12-22-sign-in-keeps-the-destination.md).
 */
const warn = (error: unknown): void => { console.warn('[push] the push lifecycle could not be loaded', error); };

/** Never rejects, like browser-lifecycle's. */
export async function signOutPushHere(cid: bigint): Promise<void> {
  try {
    await (await import('./browser-lifecycle')).signOutPushHere(cid);
  } catch (error: unknown) {
    warn(error);
  }
}

/** Starts the reconcile once loaded; the returned stop also cancels a start still loading. */
export function startPushReconcile(): () => void {
  let stop: (() => void) | null = null;
  let stopped: boolean = false;
  import('./browser-lifecycle')
    .then((lifecycle: typeof import('./browser-lifecycle')): void => { if (!stopped) stop = lifecycle.startPushReconcile(); })
    .catch(warn);
  return (): void => {
    stopped = true;
    stop?.();
  };
}
