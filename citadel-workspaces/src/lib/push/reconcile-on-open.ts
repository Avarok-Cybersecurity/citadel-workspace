/**
 * When the page reconciles its push registration (lifecycle.ts `reconcilePush`): once as the
 * workspace opens, and again whenever the service worker says it renewed the subscription
 * (public/push-sw.js posts `{type: SUBSCRIPTION_CHANGED_MESSAGE_TYPE}`). One run at a time: a
 * message during a run asks for one more run after it, never a second in parallel.
 */
import { SUBSCRIPTION_CHANGED_MESSAGE_TYPE } from './lifecycle-message';

export interface ReconcileWindow {
  /** `navigator.serviceWorker.addEventListener('message', …)`; null where there is no service worker. */
  onWorkerMessage: ((listener: (data: unknown) => void) => () => void) | null;
}

export function subscriptionChanged(data: unknown): boolean {
  return data !== null && typeof data === 'object' && (data as Record<string, unknown>).type === SUBSCRIPTION_CHANGED_MESSAGE_TYPE;
}

/** Reconciles now and on every renewal the worker reports; `report` hears each failure. Returns the unsubscribe. */
export function installPushReconcile(win: ReconcileWindow, reconcile: () => Promise<unknown>, report: (error: unknown) => void): () => void {
  let running: boolean = false;
  let again: boolean = false;
  const run = (): void => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    reconcile().catch(report).finally((): void => {
      running = false;
      if (again) {
        again = false;
        run();
      }
    });
  };
  run();
  if (win.onWorkerMessage === null) return (): void => {};
  return win.onWorkerMessage((data: unknown): void => {
    if (subscriptionChanged(data)) run();
  });
}
