/**
 * An installing service worker, followed to its end. It is given up on only when it stops moving,
 * never for taking long: a whole build over a slow line is minutes of steady download, and calling
 * that a failure asked people to press Try again for an update that was finishing by itself.
 *
 * What says it moves is the worker's own byte count (public/precache-progress-sw.js), which is also
 * what the banner's progress shows.
 */
import { TIMEOUT } from '@/lib/timeout-constants';
import { PRECACHE_PROGRESS_QUERY, readCount } from './precache-count';
import { tellUpdateProgress, type UpdateBytes } from './update-progress';

/** `discarded`: the browser gave the worker up (one file failed). `stalled`: nothing has arrived for too long. */
export type InstallEnd = 'installed' | 'discarded' | 'stalled';

export interface Install {
  readonly end: InstallEnd;
  /** What it set out to download, in bytes; null when it counted nothing. */
  readonly total: number | null;
}

/** How long `worker` may go without a new byte, given what it last counted. */
function mayBeQuietFor(count: UpdateBytes | null): number {
  if (count !== null && count.received >= count.total) return TIMEOUT.SW_INSTALL_UNCOUNTED_MS;
  if (!navigator.onLine) return TIMEOUT.SW_DOWNLOAD_OFFLINE_MS;
  return count === null ? TIMEOUT.SW_INSTALL_UNCOUNTED_MS : TIMEOUT.SW_DOWNLOAD_STALL_MS;
}

export function followInstall(container: ServiceWorkerContainer, worker: ServiceWorker): Promise<Install> {
  return new Promise<Install>((resolve: (install: Install) => void): void => {
    let count: UpdateBytes | null = null;
    let movedAt: number = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const end = (how: InstallEnd): void => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      container.removeEventListener('message', onMessage);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', waitForMore);
      resolve({ end: how, total: count === null ? null : count.total });
    };
    const waitForMore = (): void => {
      clearTimeout(timer);
      timer = setTimeout((): void => end('stalled'), Math.max(0, movedAt + mayBeQuietFor(count) - Date.now()));
    };
    const moved = (): void => {
      movedAt = Date.now();
      waitForMore();
    };
    // Back online, the download gets its whole time again.
    const onOnline = (): void => moved();
    const onMessage = (event: MessageEvent<unknown>): void => {
      const next: UpdateBytes | null = readCount(event.data);
      if (next === null) return;
      tellUpdateProgress({ kind: 'bytes', ...next });
      const grew: boolean = count === null || next.total !== count.total || next.received > count.received;
      count = next;
      if (grew) moved();
    };
    const onState = (): void => {
      if (worker.state === 'redundant') end('discarded');
      else if (worker.state !== 'parsed' && worker.state !== 'installing') end('installed');
    };

    worker.addEventListener('statechange', onState);
    container.addEventListener('message', onMessage);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', waitForMore);
    waitForMore();
    onState();
    if (worker.state === 'installing') worker.postMessage({ type: PRECACHE_PROGRESS_QUERY });
  });
}
