/**
 * Recover a window whose chunks were replaced underneath it, once, and never over a departure
 * already under way.
 *
 * `skipWaiting` takes over EVERY client at once, so the moment one window accepts an update the
 * new precache is active everywhere, and the old hashed chunks are gone from it and 404 from
 * nginx, which serves only the current build. Every route in this app is lazy, so any other open
 * window that then navigates somewhere it had not visited fails its dynamic import. Vite fires
 * `vite:preloadError` for exactly this, and a reload is the answer: the new build is already the
 * one installed. `preventDefault` keeps the rejection from reaching the error boundary while the
 * reload is in flight.
 *
 * But a reload or navigation the page already started cancels its in-flight imports too, and
 * WebKit and Firefox report each one as a failed import after `beforeunload` (Firefox before
 * `pagehide`). Reloading then replaced the departure under way with a second reload (#544). So:
 *
 * - after `beforeunload` or `pagehide`, a failed import is the departure's, not a missing chunk;
 *   it is left alone, neither reloaded over nor prevented, so the importer sees the real error;
 * - a `beforeunload` the user answered by staying is undone by their next input, and a page
 *   restored from the back-forward cache by `pageshow`;
 * - at most one reload: once it is started, later failures are only prevented;
 * - where a reload would cost something now, the importer sees the real error, and the reload waits
 *   until it costs nothing, or a minute and carries what is unsent (last-resort-reload.ts). Where it
 *   could not be carried, the person is asked instead.
 *
 * Vite reads `defaultPrevented` as soon as the event returns, so the decision has to be made
 * synchronously; a prevented event resolves the import to `undefined`, which is why a failure
 * that will not be reloaded must not be prevented.
 */

export interface ChunkRecoveryIo {
  /** Where Vite dispatches `vite:preloadError` and the page's departure events arrive: the window. */
  readonly target: Pick<EventTarget, 'addEventListener'>;
  /** The app's one page reload (reloadPage). */
  readonly reload: () => void;
  /** Whether a reload costs nothing now. */
  readonly losesNothing: () => boolean;
  /** Resolves when a reload may be made after all, or false when it would lose something (nothingLeftToLose). */
  readonly nothingLeftToLose: () => Promise<boolean>;
  /** Asks the person to reload. */
  readonly offerReload: () => void;
  readonly warn: (message: string) => void;
}

export const PRELOAD_ERROR_EVENT: string = 'vite:preloadError';
const DEPARTING: readonly string[] = ['beforeunload', 'pagehide'];
const STILL_HERE: readonly string[] = ['pageshow', 'pointerdown', 'keydown'];
const SUPERSEDED_MESSAGE: string = 'A chunk went missing, which means this window is running a superseded build. Reloading.';

export function installChunkRecovery(io: ChunkRecoveryIo): void {
  let departing: boolean = false;
  let reloading: boolean = false;
  let waiting: boolean = false;
  const reload = (): void => {
    reloading = true;
    io.warn(SUPERSEDED_MESSAGE);
    io.reload();
  };
  const whenItCostsNothing = async (): Promise<void> => {
    waiting = true;
    const free: boolean = await io.nothingLeftToLose();
    waiting = false;
    if (reloading || departing) return;
    if (free) reload();
    else io.offerReload();
  };
  for (const type of DEPARTING) io.target.addEventListener(type, (): void => { departing = true; });
  for (const type of STILL_HERE) io.target.addEventListener(type, (): void => { departing = false; }, { capture: true });
  io.target.addEventListener(PRELOAD_ERROR_EVENT, (event: Event): void => {
    if (reloading) {
      event.preventDefault();
      return;
    }
    if (departing || waiting) return;
    if (!io.losesNothing()) {
      void whenItCostsNothing();
      return;
    }
    event.preventDefault();
    reload();
  });
}
