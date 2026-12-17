import { createValueStore, type ValueStore } from '@/lib/value-store';

/**
 * That a newer build of the app is out, and what "Reload" should do about it.
 *
 * This used to be a toast. A toast can be dismissed, fades from memory, and sits
 * among ordinary notifications — while a page left open across a deploy keeps
 * running code the server no longer serves: its lazy chunks 404, and the agent it
 * talks to may already speak the newer protocol. So it is a banner that stays
 * until the page is reloaded (DeployBanner).
 *
 * - `waiting`: the service worker has the new build installed; accepting hands it
 *   control (SKIP_WAITING) and reloads.
 * - `activated-elsewhere`: another window accepted it; this one only reloads.
 * - `deployed`: found by polling `/version.json` in a page no worker controls yet;
 *   accepting waits for the new build's worker, if there is one, then reloads.
 * - `stale`: another open tab runs a newer build (multi-instance/tab-staleness.ts), or the
 *   kill switch could not reload this one. Accepting applies any waiting worker, then reloads.
 */
export type DeployNoticeReason = 'waiting' | 'activated-elsewhere' | 'deployed' | 'stale';

export interface DeployNotice {
  readonly reason: DeployNoticeReason;
  readonly accept: () => void;
}

const store: ValueStore<DeployNotice | null> = createValueStore<DeployNotice | null>('deploy-notice', null);

/**
 * Where a notice goes before the banner: the silent update (silent-update.ts) takes it without
 * asking when nobody is signed in, and calls `show` otherwise. Unset, every notice is the banner.
 */
export type DeployNoticeRouter = (notice: DeployNotice, show: (notice: DeployNotice) => void) => void;
let router: DeployNoticeRouter | null = null;
export function routeDeployNotices(next: DeployNoticeRouter | null): void {
  router = next;
}

/**
 * A router whose code is loaded on the first notice (`load`, a dynamic import). One load serves every
 * notice, so they reach it in the order they were raised: a deploy raises `stale` and then `deployed`
 * together, and an import of their own each let the second overtake the first. Unloadable, each
 * notice is the banner.
 */
export function lazyDeployNoticeRouter(load: () => Promise<{ readonly routeSilently: DeployNoticeRouter }>): DeployNoticeRouter {
  let loaded: Promise<{ readonly routeSilently: DeployNoticeRouter }> | null = null;
  return (notice: DeployNotice, show: (notice: DeployNotice) => void): void => {
    loaded ??= load();
    loaded.then((m: { readonly routeSilently: DeployNoticeRouter }): void => m.routeSilently(notice, show), (): void => show(notice));
  };
}

/**
 * Raise the notice. A `waiting` offer is not replaced by a `deployed` one: both
 * describe the same build, and only the former activates the worker that serves
 * it — a plain reload under that worker would load the old build again.
 */
function raise(notice: DeployNotice): void {
  const current: DeployNotice | null = store.get();
  if (current?.reason === 'waiting' && notice.reason === 'deployed') return;
  // A stale tab opens no connection until it reloads, so "out of date" stays true once its worker
  // has the build too, and its Reload already hands control to that worker (watch-tab-staleness.ts).
  // Replacing it re-titled the same banner "Update available" seconds later.
  if (current?.reason === 'stale' && (notice.reason === 'waiting' || notice.reason === 'deployed')) return;
  // Any other notice already names the newer build, and says how to get it.
  if (current !== null && notice.reason === 'stale') return;
  store.set(notice);
}

/** A newer build is out: the banner, or the silent update where one is routed (routeDeployNotices). */
export function offerDeployNotice(notice: DeployNotice): void {
  if (router === null) raise(notice);
  else router(notice, raise);
}

export const getDeployNotice: () => DeployNotice | null = store.get;
export const subscribeDeployNotice: (listener: () => void) => () => void = store.subscribe;

export function clearDeployNoticeForTests(): void {
  store.set(null);
}
