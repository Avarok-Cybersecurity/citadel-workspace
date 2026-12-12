import { TIMEOUT } from '@/lib/timeout-constants';
import { debugLog } from '@/lib/debug-config';

/**
 * Hand control to a service worker that is sitting in `waiting`, if there is one.
 *
 * A plain `location.reload()` does NOT activate a waiting worker: the old one
 * keeps controlling the page, so it keeps serving the old precached shell. That
 * is fine for an ordinary reload, and fatal for the one case where it matters —
 * a build that crashes at render.
 *
 * In that case the error boundary is showing, which means `PwaUpdatePrompt` is
 * unmounted, and it is the ONLY thing in the app that sends SKIP_WAITING. A fixed
 * build can therefore download, install, and sit in `waiting` for ever while the
 * user presses "Reload workspace" against the same crash. Recovery otherwise
 * requires closing every tab on the origin, which nothing tells the user.
 *
 * Resolves `true` only if a new worker actually took control. The caller should
 * reload either way — the user pressed a button and is owed an outcome.
 */
export async function applyWaitingUpdate(): Promise<boolean> {
  const container: ServiceWorkerContainer | undefined = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!container) return false;

  const registration: ServiceWorkerRegistration | undefined = await container.getRegistration().catch((): undefined => undefined);
  const waiting: ServiceWorker | null | undefined = registration?.waiting;
  if (!waiting) return false;
  return handControlTo(container, waiting);
}

/** Resolves with what `listen` settles first, or `fallback` after `ms`; stops listening either way. */
function settleWithin<T>(ms: number, fallback: T, listen: (settle: (value: T) => void) => () => void): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled: boolean = false;
    let stop: (() => void) | null = null;
    const settle = (value: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop?.();
      resolve(value);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => settle(fallback), ms);
    stop = listen(settle);
    if (settled) stop();
  });
}

/** SKIP_WAITING to `waiting`, then true once it controls the page (false after SW_ACTIVATION_MS). */
function handControlTo(container: ServiceWorkerContainer, waiting: ServiceWorker): Promise<boolean> {
  const tookControl: Promise<boolean> = settleWithin(TIMEOUT.SW_ACTIVATION_MS, false, (settle) => {
    const onControllerChange = (): void => settle(true);
    container.addEventListener('controllerchange', onControllerChange);
    return (): void => container.removeEventListener('controllerchange', onControllerChange);
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
  return tookControl;
}

/** Until `worker` leaves `installing`: true once installed, false if it was discarded. */
function finishesInstalling(worker: ServiceWorker): Promise<boolean> {
  return settleWithin(TIMEOUT.SW_INSTALL_MS, false, (settle) => {
    const check = (): void => {
      if (worker.state === 'redundant') settle(false);
      else if (worker.state !== 'parsed' && worker.state !== 'installing') settle(true);
    };
    worker.addEventListener('statechange', check);
    check();
    return (): void => worker.removeEventListener('statechange', check);
  });
}

/**
 * The newer build's worker once it is installed and waiting, or null if there is none.
 *
 * update() is asked only when nothing is installing or waiting yet. It resolves after the
 * registration's `installing` is set (the Install algorithm sets it before resolving the job),
 * so an `installing` still null afterwards means the deployed worker is the one running.
 */
async function installedNewWorker(container: ServiceWorkerContainer): Promise<ServiceWorker | null> {
  const registration: ServiceWorkerRegistration | undefined = await container.getRegistration();
  if (!registration) return null;
  if (!registration.installing && !registration.waiting) await registration.update();
  const installing: ServiceWorker | null = registration.installing;
  if (installing && !(await finishesInstalling(installing))) return null;
  return registration.waiting;
}

/**
 * Get the newer build's worker in control of this page: the one waiting, the one still
 * installing once it finishes, or the one update() finds. Resolves `true` only if it took
 * control; every wait is bounded (SW_INSTALL_MS, then SW_ACTIVATION_MS).
 */
export async function activateNewWorker(container: ServiceWorkerContainer | undefined): Promise<boolean> {
  if (!container) return false;
  const waiting: ServiceWorker | null = await settleWithin<ServiceWorker | null>(TIMEOUT.SW_INSTALL_MS, null, (settle) => {
    installedNewWorker(container).then(settle, (error: unknown): void => {
      debugLog('PWA', 'Could not get the new service worker', error);
      settle(null);
    });
    return (): void => undefined;
  });
  if (!waiting) return false;
  return handControlTo(container, waiting);
}

let attempt: Promise<void> | null = null;

/**
 * Reload into the newest build: activate its worker first, since a reload under the old one
 * serves the old build again, then reload — always, even when that fails or times out, since
 * the user pressed a button and is owed an outcome. Asked again while an attempt is pending
 * (a second press, the auto-reload), it joins that attempt rather than starting another.
 */
export function reloadIntoTheNewWorker(container: ServiceWorkerContainer | undefined, reload: () => void): Promise<void> {
  attempt ??= (async (): Promise<void> => {
    try {
      const tookControl: boolean = await activateNewWorker(container);
      if (!tookControl) debugLog('PWA', 'No new service worker took control; reloading anyway');
    } finally {
      attempt = null;
      reload();
    }
  })();
  return attempt;
}
