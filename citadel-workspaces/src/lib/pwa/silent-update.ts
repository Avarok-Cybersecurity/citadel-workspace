/**
 * A newer build, taken without asking when nobody is signed in in this browser (owner, 2026-12-17).
 *
 * The deploy banner (DeployBanner) asks before reloading because a reload drops a live session's
 * socket, calls and editor state. With no session in any tab, there is nothing to drop: the banner
 * only made a returning visitor press Reload on every page. So each deploy notice is routed here
 * (deploy-notice.ts) and:
 * - someone is signed in (or it cannot be told): the banner, exactly as before;
 * - nobody is: the update is downloaded, then applied in the background, once the page is quiet -- nothing typed into
 *   a field, no download running, nothing holding a reload (reload-safety.ts). A page that is not
 *   quiet is asked again whenever it may have become so: a navigation empties its form.
 * Sign-in and quiet are asked again after the download, which may take minutes, just before
 * applying: someone who signed in meanwhile gets the banner, not a reload.
 *
 * A site can name a build it does not serve yet (a deploy half way round the edge), and the reload then lands
 * on the old one again: taken silently once per build, and asked on the banner after that.
 *
 * Pure: the session reading, the page's quiet and the two outcomes are the edges' (silent-update-page.ts).
 */
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import type { DeployNotice } from './deploy-notice';

/** What says whether anyone is signed in in this browser. */
export interface SessionReading {
  /** The session this tab holds, if any. */
  readonly thisTab: bigint | null;
  /** The sessions the other tabs of this browser registered (multi-instance registry). */
  readonly otherTabs: readonly (bigint | null)[];
  /** The agent's GetSessions answer -- every session it holds, orphans included -- or null when none came in time. */
  readonly agent: ActiveSessionsResult | null;
  /** Sessions this browser remembers (the connection store), read only when the agent did not answer. */
  readonly remembered: number;
}

/** Nobody signed in: no tab holds a session, and the agent (or, without its answer, this browser's store) has none. */
export function nobodySignedIn(r: SessionReading): boolean {
  if (r.thisTab !== null || r.otherTabs.some((cid: bigint | null): boolean => cid !== null)) return false;
  if (r.agent !== null && r.agent.ok) return r.agent.sessions.length === 0;
  return r.remembered === 0;
}

export interface SilentUpdateIO {
  /** Settled across tabs (nobodySignedIn over the live reading); a rejection is "cannot be told". */
  readonly signedOut: () => Promise<boolean>;
  /** This tab already reloaded silently out of the build it still runs: another reload would only repeat that. */
  readonly alreadyTried: () => boolean;
  /** Something a reload would cost: a field being typed in, a download, a reload hold. */
  readonly busy: () => boolean;
  /** Runs `run` whenever the page may have become quiet; the result stops it. */
  readonly whenMaybeQuiet: (run: () => void) => () => void;
  /** Download and install the newer build, taking nothing over; false if it could not be. */
  readonly install: () => Promise<boolean>;
  /** Raise the banner (the deploy notice store). */
  readonly show: (notice: DeployNotice) => void;
  /**
   * Take the update now: the notice's own accept, as the banner's press would. `failed` is called
   * if the newer build could not be installed: nobody was shown the attempt, so the banner is.
   */
  readonly apply: (notice: DeployNotice, failed: () => void) => void;
}

/** A router for deploy notices (deploy-notice.ts `routeDeployNotices`). */
export function createSilentUpdater(io: SilentUpdateIO): (notice: DeployNotice) => void {
  let pending: DeployNotice | null = null;
  let bannerShown: boolean = false;
  let installed: boolean = false;
  let applied: boolean = false;
  let deciding: boolean = false;
  let again: boolean = false;
  let stopWatching: (() => void) | null = null;

  const stop = (): void => {
    stopWatching?.();
    stopWatching = null;
  };
  const toBanner = (notice: DeployNotice): void => {
    stop();
    pending = null;
    bannerShown = true;
    io.show(notice);
  };
  const decide = async (): Promise<void> => {
    if (deciding) { again = true; return; }
    deciding = true;
    try {
      const notice: DeployNotice | null = pending;
      if (notice === null || applied) return;
      const signedOut: boolean = await io.signedOut().catch((): boolean => false);
      if (pending !== notice && pending !== null) { again = true; return; }
      if (!signedOut || io.alreadyTried()) { toBanner(notice); return; }
      if (!installed) {
        installed = await io.install().catch((): boolean => false);
        if (installed) again = true;
        else toBanner(pending ?? notice);
        return;
      }
      if (io.busy()) {
        stopWatching ??= io.whenMaybeQuiet((): void => { void decide(); });
        return;
      }
      stop();
      applied = true;
      // Unseen, a failed install was the end of it: every later notice was dropped as already
      // applied, and the page stayed on the old build with nothing on screen (2026-12-20).
      io.apply(notice, (): void => {
        applied = false;
        toBanner(notice);
      });
    } finally {
      deciding = false;
      if (again) { again = false; void decide(); }
    }
  };

  return (notice: DeployNotice): void => {
    if (bannerShown) { io.show(notice); return; }
    if (applied) return;
    // The same precedence as the banner's store: a worker that is waiting is what serves the new build.
    if (pending !== null && !(pending.reason === 'deployed' && notice.reason === 'waiting')) return;
    pending = notice;
    void decide();
  };
}
