import { TIMEOUT } from '@/lib/timeout-constants';
import { debugLog } from '@/lib/debug-config';
import { tellUpdateProgress } from './update-progress';

/** What public/precache-progress-sw.js posts while a new worker downloads its precache. */
export const PRECACHE_PROGRESS_MESSAGE: string = 'CITADEL_PRECACHE_PROGRESS';
/** Asked of an installing worker: its count so far, which it posted before anyone listened. */
export const PRECACHE_PROGRESS_QUERY: string = 'CITADEL_PRECACHE_PROGRESS_QUERY';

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
  // Downloaded and installed before the banner showed: both ticked at once.
  tellUpdateProgress({ kind: 'step', step: 'apply' });
  const tookControl: boolean = await handControlTo(container, waiting);
  if (tookControl) tellUpdateProgress({ kind: 'step', step: 'reload' });
  return tookControl;
}

/** The worker's byte counts, told to the banner's progress while `listen` lasts. */
function countDownloadedBytes(container: ServiceWorkerContainer): () => void {
  const onMessage = (event: MessageEvent<unknown>): void => {
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null) return;
    const { type, received, total } = data as { type?: unknown; received?: unknown; total?: unknown };
    if (type !== PRECACHE_PROGRESS_MESSAGE || typeof received !== 'number' || typeof total !== 'number') return;
    tellUpdateProgress({ kind: 'bytes', received, total });
  };
  container.addEventListener('message', onMessage);
  return (): void => container.removeEventListener('message', onMessage);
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
async function installedNewWorker(container: ServiceWorkerContainer): Promise<ServiceWorker | NoNewWorker> {
  const registration: ServiceWorkerRegistration | undefined = await container.getRegistration();
  if (!registration) return 'none-newer';
  if (!registration.installing && !registration.waiting) await registration.update();
  const installing: ServiceWorker | null = registration.installing;
  if (installing) {
    const stopCounting: () => void = countDownloadedBytes(container);
    installing.postMessage({ type: PRECACHE_PROGRESS_QUERY });
    const installed: boolean = await finishesInstalling(installing).finally(stopCounting);
    if (!installed) return 'failed';
  }
  if (!registration.waiting) return 'none-newer';
  tellUpdateProgress({ kind: 'step', step: 'apply' });
  return registration.waiting;
}

type NoNewWorker = 'none-newer' | 'failed';
/** What reloading into the newest build came to: its worker in control, none newer, or a failed install or hand-over. */
export type NewWorkerOutcome = 'took-control' | NoNewWorker;

/**
 * Get the newer build's worker in control of this page: the one waiting, the one still
 * installing once it finishes, or the one update() finds. Resolves `true` only if it took
 * control; every wait is bounded (SW_INSTALL_MS, then SW_ACTIVATION_MS).
 */
export async function activateNewWorker(container: ServiceWorkerContainer | undefined): Promise<boolean> {
  return (await newWorkerInControl(container)) === 'took-control';
}

/** activateNewWorker, saying why not: no newer worker, or one that failed to install or take control. */
export async function newWorkerInControl(container: ServiceWorkerContainer | undefined): Promise<NewWorkerOutcome> {
  if (!container) return 'none-newer';
  const found: ServiceWorker | NoNewWorker = await settleWithin<ServiceWorker | NoNewWorker>(TIMEOUT.SW_INSTALL_MS, 'failed', (settle) => {
    installedNewWorker(container).then(settle, (error: unknown): void => {
      debugLog('PWA', 'Could not get the new service worker', error);
      settle('failed');
    });
    return (): void => undefined;
  });
  if (found === 'none-newer' || found === 'failed') return found;
  // A page no worker controls (a first visit) hears no controllerchange: the new worker active is
  // the outcome there, and the reload is what it controls.
  const active: boolean = (await handControlTo(container, found)) || found.state === 'activating' || found.state === 'activated';
  if (!active) return 'failed';
  tellUpdateProgress({ kind: 'step', step: 'reload' });
  return 'took-control';
}

let attempt: Promise<void> | null = null;

/**
 * Reload into the newest build: activate its worker first, since a reload under the old one
 * serves the old build again, then reload. Asked again while an attempt is pending (a second
 * press, the auto-reload), it joins that attempt rather than starting another.
 *
 * `whenItFails`: what a failed install or hand-over calls for. `reload` (the crashed build's
 * boundary, which has nothing else to offer): reload anyway, the person is owed an outcome.
 * `report` (the update banner): say so on the banner, whose Try again goes on from there; a reload
 * under the old worker would only serve the old build again. With no newer worker, it reloads.
 */
export function reloadIntoTheNewWorker(container: ServiceWorkerContainer | undefined, reload: () => void, whenItFails: 'reload' | 'report'): Promise<void> {
  attempt ??= (async (): Promise<void> => {
    let outcome: NewWorkerOutcome = 'failed';
    try {
      outcome = await newWorkerInControl(container);
      if (outcome !== 'took-control') debugLog('PWA', `No new service worker took control (${outcome})`);
    } finally {
      attempt = null;
      if (outcome === 'failed' && whenItFails === 'report') {
        tellUpdateProgress({ kind: 'failed' });
      } else {
        tellUpdateProgress({ kind: 'step', step: 'reload' });
        reload();
      }
    }
  })();
  return attempt;
}
