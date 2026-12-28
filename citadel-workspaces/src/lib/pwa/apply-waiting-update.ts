import { TIMEOUT } from '@/lib/timeout-constants';
import { debugLog } from '@/lib/debug-config';
import { whenItCanGoOn, type Failure } from './carry-on';
import { followInstall, type Install } from './follow-install';
import { onReloadSafe, reloadIsSafe } from './reload-safety';
import { settleWithin } from './settle-within';
import { tellUpdateProgress, updateProgress, type UpdateProgress } from './update-progress';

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
  const tookControl: boolean = await handControlTo(container, waiting, TIMEOUT.SW_TAKEOVER_MS);
  if (tookControl) tellUpdateProgress({ kind: 'step', step: 'reload' });
  return tookControl;
}

/** The new worker is the one the next load gets: a load made while it activates waits for it. */
const inControl = (worker: ServiceWorker): boolean => worker.state === 'activating' || worker.state === 'activated';

/**
 * SKIP_WAITING to `worker`, then true once it takes over, false after `ms`. A page no worker controls
 * (a first visit) hears no controllerchange: the worker's own state is the outcome there.
 */
function handControlTo(container: ServiceWorkerContainer, worker: ServiceWorker, ms: number): Promise<boolean> {
  if (inControl(worker)) return Promise.resolve(true);
  const tookControl: Promise<boolean> = settleWithin<boolean>(ms, false, (settle: (value: boolean) => void): (() => void) => {
    const onControllerChange = (): void => settle(true);
    const onState = (): void => { if (inControl(worker)) settle(true); else if (worker.state === 'redundant') settle(false); };
    container.addEventListener('controllerchange', onControllerChange);
    worker.addEventListener('statechange', onState);
    return (): void => {
      container.removeEventListener('controllerchange', onControllerChange);
      worker.removeEventListener('statechange', onState);
    };
  });
  worker.postMessage({ type: 'SKIP_WAITING' });
  return tookControl;
}

/** What asking for the newer build came to. */
type NewWorker =
  | { readonly kind: 'installed'; readonly worker: ServiceWorker }
  | { readonly kind: 'none-newer' }
  | Failure;

const UNREACHABLE: NewWorker = { kind: 'failed', why: 'unreachable' };
const BROKEN: NewWorker = { kind: 'failed', why: 'broken' };

/** The site's answer, or a rejection once it has had SW_UPDATE_CHECK_MS. */
async function answered<T>(asked: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late: Promise<never> = new Promise<never>((_: (v: never) => void, reject: (why: Error) => void): void => {
    timer = setTimeout((): void => reject(new Error('the update check was not answered')), TIMEOUT.SW_UPDATE_CHECK_MS);
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The newer build's worker once it is installed and waiting.
 *
 * update() is asked only when nothing is installing or waiting yet. It resolves after the
 * registration's `installing` is set (the Install algorithm sets it before resolving the job),
 * so an `installing` still null afterwards means the deployed worker is the one running.
 *
 * One file that did not come discards the whole worker, so the update is asked for once more by
 * itself: what the first one stored is kept, and only the rest is downloaded. And again for as long
 * as each stores something the one before it did not, as on a line that keeps dropping: what is
 * missing only shrinks, so that ends.
 */
async function installedNewWorker(container: ServiceWorkerContainer): Promise<NewWorker> {
  const registration: ServiceWorkerRegistration | undefined = await answered(container.getRegistration());
  if (!registration) return { kind: 'none-newer' };
  if (!registration.installing && !registration.waiting) await answered(registration.update());
  let missing: number | null = null;
  for (let first: boolean = true; registration.installing; first = false) {
    const installing: ServiceWorker = registration.installing;
    const { end, total }: Install = await followInstall(container, installing);
    if (end === 'installed') break;
    if (end === 'stalled') return { kind: 'failed', why: 'stopped', worker: installing };
    if (!navigator.onLine) return UNREACHABLE;
    const gained: boolean = missing !== null && total !== null && total < missing;
    if (!first && !gained) return BROKEN;
    missing = total;
    debugLog('PWA', 'The new service worker was discarded; asking for it again');
    await answered(registration.update());
  }
  return registration.waiting ? { kind: 'installed', worker: registration.waiting } : { kind: 'none-newer' };
}

const findNewWorker = (container: ServiceWorkerContainer): Promise<NewWorker> =>
  installedNewWorker(container).catch((error: unknown): NewWorker => {
    debugLog('PWA', 'Could not get the new service worker', error);
    return UNREACHABLE;
  });

/** Downloads and installs the newer build, taking nothing over: false if it could not be. */
export async function installNewWorker(container: ServiceWorkerContainer | undefined): Promise<boolean> {
  return !container || (await findNewWorker(container)).kind !== 'failed';
}

/**
 * Get the newer build's worker in control of this page: the one waiting, the one still installing
 * once it finishes, or the one update() finds. The worker, once it has control; otherwise why not.
 */
async function newWorkerInControl(container: ServiceWorkerContainer, takeoverMs: number, mayTakeOver: () => Promise<void>): Promise<NewWorker> {
  const found: NewWorker = await findNewWorker(container);
  if (found.kind !== 'installed') return found;
  await mayTakeOver();
  tellUpdateProgress({ kind: 'step', step: 'apply' });
  try {
    return (await handControlTo(container, found.worker, takeoverMs)) ? found : { kind: 'failed', why: 'stopped', worker: found.worker };
  } catch (error: unknown) {
    debugLog('PWA', 'The new service worker could not be handed control', error);
    return BROKEN;
  }
}

/** Resolves `true` only if a newer build's worker took control; it is waited for as long as it moves. */
export async function activateNewWorker(container: ServiceWorkerContainer | undefined): Promise<boolean> {
  if (!container) return false;
  return (await newWorkerInControl(container, TIMEOUT.SW_TAKEOVER_MS, async (): Promise<void> => undefined)).kind === 'installed';
}

/** Until no call, upload or unsaved edit would be lost to a reload. */
function reloadSafe(): Promise<void> {
  if (reloadIsSafe()) return Promise.resolve();
  return new Promise<void>((resolve: () => void): void => {
    const stop: () => void = onReloadSafe((): void => { stop(); resolve(); });
  });
}

type WhenItFails = 'reload' | 'report';

/** What the person already sees of it: the page reloading, or the banner's failure with its Try again. */
export type ReloadOutcome = 'reloading' | 'said-on-banner';

/** By what a failure calls for: a crashed page's press does not wait on the banner's longer one. */
const attempts: Map<WhenItFails, Promise<ReloadOutcome>> = new Map<WhenItFails, Promise<ReloadOutcome>>();

/**
 * Reload into the newest build: activate its worker first, since a reload under the old one
 * serves the old build again, then reload. Asked again while an attempt is pending (a second
 * press, the auto-reload), it joins that attempt rather than starting another.
 *
 * `whenItFails`: what a failed install or hand-over calls for.
 * `reload` (the crashed build's boundary, which has nothing else to offer): reload anyway, and
 * within SW_INSTALL_MS however the download is going: nothing on that screen shows it.
 * `report` (the update banner): wait for as long as the download moves, and otherwise say so on the
 * banner, whose Try again goes on from there; a reload under the old worker would only serve the
 * old build again. Once the line is back it goes on without a press (carry-on.ts). A call begun, or
 * an edit left unsaved, since the press is waited for. With no newer worker, it reloads.
 *
 * Resolves once it reloads, or once the banner says that it could not.
 */
export function reloadIntoTheNewWorker(container: ServiceWorkerContainer | undefined, reload: () => void, whenItFails: WhenItFails): Promise<ReloadOutcome> {
  return reloadInto(container, reload, whenItFails, !reloadIsSafe());
}

/** `evenInACall`: pressed during a call (an upload, an unsaved edit), it reloads: that was the choice. */
function reloadInto(container: ServiceWorkerContainer | undefined, reload: () => void, whenItFails: WhenItFails, evenInACall: boolean): Promise<ReloadOutcome> {
  const pending: Promise<ReloadOutcome> | undefined = attempts.get(whenItFails);
  if (pending !== undefined) return pending;
  const attempt: Promise<ReloadOutcome> = (async (): Promise<ReloadOutcome> => {
    let found: NewWorker = { kind: 'none-newer' };
    try {
      if (container) found = whenItFails === 'reload' ? await hurried(container) : await patient(container, evenInACall);
      if (found.kind !== 'installed') debugLog('PWA', `No new service worker took control (${found.kind})`);
    } finally {
      attempts.delete(whenItFails);
    }
    if (found.kind === 'failed' && whenItFails === 'report') {
      tellUpdateProgress({ kind: 'failed' });
      if (container) goOnByItself(container, found, reload);
      return 'said-on-banner';
    }
    tellUpdateProgress({ kind: 'step', step: 'reload' });
    reload();
    return 'reloading';
  })();
  attempts.set(whenItFails, attempt);
  return attempt;
}

function hurried(container: ServiceWorkerContainer): Promise<NewWorker> {
  return settleWithin<NewWorker>(TIMEOUT.SW_INSTALL_MS, BROKEN, (settle: (value: NewWorker) => void): (() => void) => {
    void newWorkerInControl(container, TIMEOUT.SW_ACTIVATION_MS, async (): Promise<void> => undefined).then(settle);
    return (): void => undefined;
  });
}

function patient(container: ServiceWorkerContainer, evenInACall: boolean): Promise<NewWorker> {
  return newWorkerInControl(container, TIMEOUT.SW_TAKEOVER_MS, evenInACall ? async (): Promise<void> => undefined : reloadSafe);
}

/** The banner says it did not finish, and then it can: taken as if Try again had been pressed. */
function goOnByItself(container: ServiceWorkerContainer, failure: Failure, reload: () => void): void {
  // Pressed again meanwhile, put away, or failing for the agent's own reason: not this one's to take.
  const stillSaid = (): boolean => {
    const p: UpdateProgress = updateProgress.get();
    return p.kind === 'failed' && p.why === undefined;
  };
  if (!stillSaid()) return;
  const stop: () => void = whenItCanGoOn(container, failure, (): void => {
    unwatch();
    tellUpdateProgress({ kind: 'pressed' });
    void reloadInto(container, reload, 'report', false);
  });
  const unwatch: () => void = updateProgress.subscribe((): void => {
    if (stillSaid()) return;
    unwatch();
    stop();
  });
}
