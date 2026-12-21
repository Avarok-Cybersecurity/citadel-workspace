import { VERSION_MANIFEST_PATH } from './deployed-version';
import { respondToDeploy, startVersionWatch } from './version-watch';
import { activateNewWorker } from './apply-waiting-update';
import { offerStaleNotice, reloadIntoTheNewBuild, watchTabStaleness } from './watch-tab-staleness';
import { INTERVAL } from '@/lib/timeout-constants';
import { BUILD_SEQ, declareRunningEntry } from '@/lib/multi-instance/build-identity';
import { markStale } from '@/lib/multi-instance/tab-staleness';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import { lazyDeployNoticeRouter, routeDeployNotices } from './deploy-notice';

/**
 * Everything that tells this page its build is superseded, used once from main.tsx: a newer
 * deploy (the `/version.json` poll, with its kill switch) or a newer build open in another
 * tab (multi-instance/tab-staleness.ts).
 */
export function watchThisBuild(entryUrl: string): void {
  declareRunningEntry(entryUrl, window.location.origin);
  // Before any notice can be raised: with nobody signed in, an update is taken without the banner.
  routeDeployNotices(lazyDeployNoticeRouter((): Promise<typeof import('./silent-update-page')> => import('./silent-update-page')));
  watchDeployedVersion(entryUrl);
  watchTabStaleness();
}

let recheck: (() => void) | null = null;

/**
 * Ask the site now whether a newer build is out, and the worker to fetch it: for a page that has
 * just found itself out of step with the agent (lib/update), which should not wait out the poll.
 */
export function checkForNewerBuild(): void {
  recheck?.();
  void navigator.serviceWorker?.getRegistration()
    .then(async (registration: ServiceWorkerRegistration | undefined): Promise<void> => { await registration?.update(); })
    .catch((error: unknown): void => { debugLog('PWA', 'Worker update check failed', error); });
}

/** The browser's side of both. */
export function watchDeployedVersion(runningEntry: string): () => void {
  const container: ServiceWorkerContainer | undefined = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  const checkWorker = async (): Promise<void> => { await (await container?.getRegistration())?.update(); };
  return startVersionWatch({
    runningEntry,
    runningSeq: BUILD_SEQ,
    origin: window.location.origin,
    intervalMs: INTERVAL.DEPLOYED_VERSION_MS,
    fetchManifest: async (): Promise<unknown> => {
      const response: Response = await fetch(VERSION_MANIFEST_PATH, { cache: 'no-store' });
      if (!response.ok) return null;
      return response.json().catch((): null => null);
    },
    isOnline: (): boolean => navigator.onLine,
    onWake: (check: () => void): (() => void) => {
      recheck = check;
      const onVisible = (): void => { if (document.visibilityState === 'visible') check(); };
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('online', check);
      return (): void => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', check);
      };
    },
    setInterval: (fn: () => void, ms: number): unknown => window.setInterval(fn, ms),
    clearInterval: (handle: unknown): void => window.clearInterval(handle as number),
    onNewDeploy: (): void => {
      markStale('deployed');
      respondToDeploy({
        workerControlsPage: (): boolean => Boolean(container?.controller),
        checkWorker,
        reload: reloadIntoTheNewBuild,
      });
    },
    onKillSwitch: (): void => {
      markStale('deployed');
      // Loaded only when pulled. If its chunk went with the old build, Vite's preload error
      // reloads keeping drafts (main.tsx), which is what the kill switch does anyway.
      void import('./kill-switch').then(({ runKillSwitch }) => runKillSwitch({
        runningSeq: BUILD_SEQ,
        storage: browserSessionStorage(),
        checkWorker,
        activateNewWorker: (): Promise<boolean> => activateNewWorker(container),
        reload: (): void => window.location.reload(),
        offerReload: offerStaleNotice,
      })).catch((error: unknown): void => { debugLog('PWA', 'Kill switch failed', error); });
    },
  });
}
