/**
 * Binds the push wake (wake.ts) to this page at boot: the address it was opened at, and the
 * service worker's messages. The agent side is loaded only when a wake actually happens.
 */
import { installPushWake, type MailboxWakePort, type WakeRequest } from './wake';

/** The production port, loaded on first wake: session-wake-port.ts. */
export const lazySessionPort: MailboxWakePort = {
  async fetchWaiting(request: WakeRequest): Promise<void> {
    const { sessionWakePort } = await import('./session-wake-port');
    await sessionWakePort.fetchWaiting(request);
  },
};

export function startPageWake(port: MailboxWakePort): () => void {
  const worker: ServiceWorkerContainer | null = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  return installPushWake(
    {
      address: { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash },
      replaceUrl: (url: string): void => { window.history.replaceState(window.history.state, '', url); },
      onWorkerMessage: worker === null ? null : (listener: (data: unknown) => void): (() => void) => {
        const onMessage = (event: MessageEvent): void => listener(event.data);
        worker.addEventListener('message', onMessage);
        return (): void => worker.removeEventListener('message', onMessage);
      },
    },
    port,
    (error: unknown): void => { console.error('[push] the wake could not fetch what is waiting', error); },
  );
}
