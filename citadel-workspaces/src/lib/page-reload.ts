/**
 * Whether the app is reloading this page: the one place that says so. `reloadPage` (chat/draft-handoff.ts),
 * the app's only reload, says it, and an update from the moment its last step shows (reload-after-update.ts).
 *
 * The page runs on until the new one answers, and the reload cancels what it was still loading; WebKit
 * hands each to the app as a failure. So until then a failure is the departure's: the error boundary
 * says the page reloads, and the not-found page stays at "Loading a newer version".
 *
 * It does not hold for good. A reload that has not come in time (the person kept the page, the browser
 * dropped it) is over, and what it covered is shown.
 */
import { TIMEOUT } from '@/lib/timeout-constants';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export interface PageReload {
  /** Into a newer build, as far as the app knows; or the same page again. */
  readonly into: 'newer-build' | 'same-page';
  /** Everything unsent goes with it, so leaving loses nothing. */
  readonly carriesAll: boolean;
}

/** As long as the site has to answer anything else. The browser's own question stops this clock. */
export const RELOAD_COMES_WITHIN_MS: number = TIMEOUT.SERVER_REQUEST_MS;

/** Null while no reload of ours is under way. */
export const pageReload: ValueStore<PageReload | null> = createValueStore<PageReload | null>('page-reload', null);

let clock: ReturnType<typeof setTimeout> | undefined;

/** The page is about to reload; said again, the clock starts again. */
export function sayPageReloads(reload: PageReload): void {
  clearTimeout(clock);
  clock = setTimeout((): void => pageReload.set(null), RELOAD_COMES_WITHIN_MS);
  pageReload.set(reload);
}
