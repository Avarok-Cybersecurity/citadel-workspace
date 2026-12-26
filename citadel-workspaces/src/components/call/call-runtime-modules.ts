/**
 * The modules a call's manager is built from, and having them in hand before a call arrives.
 *
 * They load on demand so that the landing page does not download the call protocol
 * (use-call-runtime.ts). On demand must not mean late: an incoming call's invite waits for the
 * manager, and a manager whose module is still on its way would ring that much later. So once a
 * session is signed in they are fetched when the browser is idle, and the first invite finds them
 * there. An invite that arrives sooner still waits for the same load and rings when it lands:
 * nothing is dropped (CallProvider's inbound handler awaits ensureManager).
 */
import { useEffect } from 'react';
import { debugLog } from '@/lib/debug-config';

/** The one list: the runtime builds from what this resolves to, and the warm-up fetches the same. */
export function loadCallRuntime(): Promise<[typeof import('@/lib/call/codec-support'), typeof import('./call-health-deps'), typeof import('@/lib/call/call-manager')]> {
  return Promise.all([import('@/lib/call/codec-support'), import('./call-health-deps'), import('@/lib/call/call-manager')]);
}

/** Runs `task` when the browser has nothing better to do; returns its cancel. */
export type WhenIdle = (task: () => void) => () => void;

/** Long enough after first paint, where the browser has no idle callback (Safari). */
const IDLE_FALLBACK_MS: number = 2_000;

export const whenIdle: WhenIdle = (task: () => void): (() => void) => {
  if (typeof window.requestIdleCallback === 'function') {
    const id: number = window.requestIdleCallback(task);
    return (): void => window.cancelIdleCallback(id);
  }
  const id: number = window.setTimeout(task, IDLE_FALLBACK_MS);
  return (): void => window.clearTimeout(id);
};

/** Fetches the call runtime at idle once `selfCid` says a session is signed in. */
export function useWarmCallRuntime(selfCid: bigint | null, idle: WhenIdle, load: () => Promise<unknown>): void {
  const signedIn: boolean = selfCid !== null;
  useEffect(() => {
    if (!signedIn) return;
    return idle((): void => {
      // A fetch that fails here costs nothing: the first call asks again, and says so if it fails then.
      load().catch((error: unknown): void => debugLog('Call', 'the call runtime was not fetched ahead of a call', error));
    });
  }, [signedIn, idle, load]);
}
