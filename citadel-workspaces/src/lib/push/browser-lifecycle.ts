/**
 * lifecycle.ts over this browser, for the app's two callers: the workspace's open (NoticeShelf)
 * and an explicit sign-out (sign-out-session.ts, use-session-exit.ts). What they need is loaded on
 * use, so importing this costs the shelf nothing.
 */
import type { StoredSession } from '@/types/session-types';
import { installPushReconcile } from './reconcile-on-open';

const warn = (what: string): ((error: unknown) => void) => (error: unknown): void => { console.warn(`[push] ${what}`, error); };

/** Never rejects: a failure is reported, and the registration is unregistered at the account's next open. */
export async function signOutPushHere(cid: bigint): Promise<void> {
  const report: (error: unknown) => void = warn('this device could not be unregistered from push at sign-out; it will be when the account next opens');
  try {
    const [{ browserPushIO }, { signOutPush }] = await Promise.all([import('./push-browser'), import('./lifecycle')]);
    await signOutPush(cid, browserPushIO, report);
  } catch (error: unknown) {
    report(error);
  }
}

/** This tab's account's registration, reconciled now and on each renewal the worker reports. Returns the stop. */
export function startPushReconcile(): () => void {
  if (!('serviceWorker' in navigator)) return (): void => {};
  const worker: ServiceWorkerContainer = navigator.serviceWorker;
  return installPushReconcile(
    {
      onWorkerMessage: (listener: (data: unknown) => void): (() => void) => {
        const onMessage = (event: MessageEvent): void => listener(event.data);
        worker.addEventListener('message', onMessage);
        return (): void => worker.removeEventListener('message', onMessage);
      },
    },
    async (): Promise<void> => {
      const { connectionManager } = await import('@/lib/connection/service');
      const session: StoredSession | null = await connectionManager.getTabSelectedSession();
      if (session?.cid === undefined) return;
      const [{ browserPushIO }, { reconcilePush }] = await Promise.all([import('./push-browser'), import('./lifecycle')]);
      await reconcilePush(session.cid, browserPushIO);
    },
    warn('this device\'s push registration could not be brought up to date'),
  );
}
