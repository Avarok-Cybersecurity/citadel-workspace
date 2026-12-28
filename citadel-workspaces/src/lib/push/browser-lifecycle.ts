/**
 * lifecycle.ts over this browser, for the app's two callers: the workspace's open (NoticeShelf)
 * and an explicit sign-out (sign-out-session.ts, use-session-exit.ts). What they need is loaded on
 * use, so importing this costs the shelf nothing.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { getVariant, narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import type { WebSocketMessage } from '@/types/ws-message-types';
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

/** The agent's answers that mean an account signed in on this page, for its connection. */
const SIGNED_IN: readonly ('ConnectSuccess' | 'SessionAttached')[] = ['ConnectSuccess', 'SessionAttached'];

/** A registration that waited for its account's sign-in is finished when that comes, with this page open. */
function finishPushAfterSignIns(): () => void {
  const onMessage = (raw: unknown): void => {
    const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
    if (message === null) return;
    for (const variant of SIGNED_IN) {
      const cid: unknown = getVariant(message, variant)?.cid;
      if (typeof cid === 'bigint') {
        Promise.all([import('./push-browser'), import('./lifecycle')])
          .then(([{ browserPushIO }, { finishAfterSignIn }]) => finishAfterSignIn(cid, browserPushIO))
          .catch(warn('notifications on this device could not be finished after the sign-in'));
      }
    }
  };
  eventEmitter.on('websocket-message', onMessage);
  return (): void => { eventEmitter.off('websocket-message', onMessage); };
}

/** This tab's account's registration, reconciled now, on each renewal the worker reports, and after a sign-in it waited for. Returns the stop. */
export function startPushReconcile(): () => void {
  if (!('serviceWorker' in navigator)) return (): void => {};
  const worker: ServiceWorkerContainer = navigator.serviceWorker;
  const stopFinishing: () => void = finishPushAfterSignIns();
  const stopReconciling: () => void = installPushReconcile(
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
  return (): void => { stopFinishing(); stopReconciling(); };
}
