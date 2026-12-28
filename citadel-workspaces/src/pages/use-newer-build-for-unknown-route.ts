/**
 * An address this build does not know may be one a newer build added: a browser that has visited
 * before is served the build it keeps, whose router has never seen /sign-in, or /s. So the not-found
 * page asks the site at once which build is deployed, and takes a newer one as soon as a reload costs
 * nothing (pwa/reload-safety.ts). The reload keeps the address, its hash included.
 *
 * It asks for itself. It waited for the deploy banner's notice before, and that never came to it: a
 * newer build is said only once all of it is downloaded, not at all while nobody is signed in
 * (pwa/silent-update.ts), and as `stale` first, which this page was told to leave alone.
 *
 * Once per address per tab: if the reload lands here again, the address does not exist, or the update
 * did not take, and reloading is left to the person.
 */
import { useCallback, useEffect, useReducer, useRef, type MutableRefObject } from 'react';
import { useDeployNotice } from '@/components/pwa/DeployBanner';
import { debugLog } from '@/lib/debug-config';
import type { ReloadOutcome } from '@/lib/pwa/apply-waiting-update';
import { browserSessionStorage, reloadKeepsText, reloadPage, storageTakes } from '@/lib/chat/draft-handoff';
import { askForTheDeployedBuild, type DeployedBuild } from '@/lib/pwa/deployed-build';
import { onReloadSafe, reloadIsSafe } from '@/lib/pwa/reload-safety';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { reloadIntoTheNewBuild } from '@/lib/pwa/watch-tab-staleness';
import { markLeavingThisBuild } from '@/lib/pwa/left-this-build';
import { pageReload } from '@/lib/page-reload';
import { sessionGet, sessionSet } from '@/lib/safe-session-storage';
import { nextRoute, type UnknownRoute } from '@/pages/unknown-route-state';

export const RELOADED_FOR_KEY: string = 'citadel:not-found-reloaded-for';

export interface UnknownRouteState {
  readonly route: UnknownRoute;
  /** The person's own reload, into the newer build if there is one. */
  readonly reload: () => void;
}

/** With no storage to remember a reload in, the page makes none by itself. */
const mayReloadFor = (path: string): boolean => storageTakes(browserSessionStorage()) && sessionGet(RELOADED_FOR_KEY) !== path;
const costsNothing = (): boolean => reloadIsSafe() && reloadKeepsText(browserSessionStorage());

export function useNewerBuildForUnknownRoute(path: string): UnknownRouteState {
  const found: boolean = useDeployNotice() !== null;
  const [route, setRoute] = useReducer(nextRoute, path, (first: string): UnknownRoute => (mayReloadFor(first) ? 'asking' : 'missing'));
  const underWay: MutableRefObject<boolean> = useRef<boolean>(false);

  const load: () => void = useCallback((): void => {
    if (underWay.current) return; // A notice of the same build, meanwhile.
    underWay.current = true;
    setRoute('loading');
    tellUpdateProgress({ kind: 'pressed' });
    void reloadIntoTheNewBuild().then((outcome: ReloadOutcome): void => {
      if (outcome === 'reloading') {
        if (!sessionSet(RELOADED_FOR_KEY, path)) debugLog('NotFound', 'The session store cannot keep the reload made for', path);
        markLeavingThisBuild();
      } else {
        underWay.current = false;
        setRoute('load-failed'); // The banner says why, and offers Try again.
      }
    });
  }, [path]);

  useEffect(() => {
    if (!mayReloadFor(path)) {
      setRoute('missing');
      return undefined;
    }
    let left: boolean = false;
    let unanswered: boolean = false;
    const stops: Array<() => void> = [(): void => { left = true; }];
    const take = (): void => {
      if (costsNothing()) load();
      else {
        setRoute('held');
        stops.push(onReloadSafe((): void => { if (!left && costsNothing()) load(); }));
      }
    };
    const ask = async (): Promise<void> => {
      setRoute('asking');
      const build: DeployedBuild = await askForTheDeployedBuild();
      if (left) return;
      unanswered = build === 'unknown';
      if (build === 'newer') take();
      else setRoute(build === 'this-one' ? 'missing' : 'unknown');
    };
    const onOnline = (): void => { if (unanswered) void ask(); };
    window.addEventListener('online', onOnline);
    stops.push((): void => window.removeEventListener('online', onOnline));
    if (found) take();
    else void ask();
    return (): void => { for (const stop of stops) stop(); };
  }, [path, found, load]);

  // The reload was made and has not come: this page stays, and says what it knows.
  useEffect((): (() => void) => pageReload.subscribe((): void => {
    if (pageReload.get() !== null || !underWay.current) return;
    underWay.current = false;
    setRoute('load-failed');
  }), []);

  const reload = async (): Promise<void> => {
    setRoute('asking');
    const build: DeployedBuild = await askForTheDeployedBuild();
    if (build === 'newer') load();
    else if (navigator.onLine) reloadPage();
    else setRoute('unknown');
  };
  return { route, reload: (): void => { void reload(); } };
}
