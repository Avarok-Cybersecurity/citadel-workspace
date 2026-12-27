/**
 * One press of Reload on the update banner, over the stand-in worker (fake-worker-container.ts) and a
 * clock the test turns: what the banner said, and whether the page reloaded.
 */
import { vi } from 'vitest';
import { TIMEOUT } from '@/lib/timeout-constants';
import { reloadIntoTheNewWorker } from '../apply-waiting-update';
import { PRECACHE_PROGRESS_MESSAGE } from '../precache-count';
import { tellUpdateProgress, updateProgress, UPDATE_IDLE, type UpdateProgress } from '../update-progress';
import { fakeContainer, type FakeContainer } from './fake-worker-container';

export const SECOND: number = 1_000;
export const TOTAL: number = 9_000_000;

export interface OnePress {
  readonly f: FakeContainer;
  press: () => Promise<void>;
  /** The worker counts `received` of `total`. */
  count: (received: number, total?: number) => void;
  after: (ms: number) => Promise<unknown>;
  reloads: () => number;
  saidFailed: () => number;
  /** What the browser says of its connection. */
  online: (is: boolean) => void;
  /** Ends whatever the test left pending: an attempt under way is the module's own. */
  end: () => Promise<void>;
}

export function onePress(): OnePress {
  vi.useFakeTimers();
  const f: FakeContainer = fakeContainer();
  f.deployNewBuild();
  updateProgress.set(UPDATE_IDLE);
  let failures: number = 0;
  let was: UpdateProgress['kind'] = 'idle';
  const stop: () => void = updateProgress.subscribe((): void => {
    const is: UpdateProgress['kind'] = updateProgress.get().kind;
    if (is === 'failed' && was !== 'failed') failures += 1;
    was = is;
  });
  const after = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  return {
    f,
    after,
    press: async (): Promise<void> => {
      tellUpdateProgress({ kind: 'pressed' });
      void reloadIntoTheNewWorker(f.container, (): void => { f.log.push('reload'); }, 'report');
      await after(0);
    },
    count: (received: number, total: number = TOTAL): void => f.postFromWorker({ type: PRECACHE_PROGRESS_MESSAGE, received, total }),
    reloads: (): number => f.log.filter((e: string): boolean => e === 'reload').length,
    saidFailed: (): number => failures,
    online: (is: boolean): void => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(is);
      window.dispatchEvent(new Event(is ? 'online' : 'offline'));
    },
    end: async (): Promise<void> => {
      if (f.registration.installing) f.finishInstall();
      await after(TIMEOUT.SW_INSTALL_UNCOUNTED_MS);
      stop();
      vi.restoreAllMocks();
      vi.useRealTimers();
    },
  };
}
