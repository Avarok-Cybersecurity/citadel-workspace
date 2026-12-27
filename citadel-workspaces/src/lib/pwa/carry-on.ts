/**
 * An update the banner said had not finished, going on by itself once the line is back. A phone or a
 * laptop on one drops off its network and returns to it many times a day; pressing Try again each
 * time is not the person's work.
 *
 * Two ways a dead line ends an attempt, so two things are watched for:
 * - `stopped`: the worker is still there, waiting for bytes. It moves again, or the browser gives it up.
 * - `unreachable`: there is no worker, or no answer about one. The site is asked again when the
 *   browser says it is online, and every so often besides: behind another device's hotspot the
 *   browser stays "online" throughout. Asking is one small request, and shows nothing.
 */
import { TIMEOUT } from '@/lib/timeout-constants';
import { readCount } from './precache-count';
import type { UpdateBytes } from './update-progress';

/** Why an attempt ended without the new build. `broken`: the site answers, and the build still does not install. */
export type Failure =
  | { readonly kind: 'failed'; readonly why: 'stopped'; readonly worker: ServiceWorker }
  | { readonly kind: 'failed'; readonly why: 'unreachable' | 'broken' };

/** Calls `run` once, when `worker` gets further or is given up, or a byte arrives. Returns the stop. */
function whenItMoves(container: ServiceWorkerContainer, worker: ServiceWorker, run: () => void): () => void {
  let last: number | null = null;
  const onMessage = (event: MessageEvent<unknown>): void => {
    const count: UpdateBytes | null = readCount(event.data);
    if (count === null) return;
    const grew: boolean = last !== null && count.received > last;
    last = count.received;
    if (grew) run();
  };
  worker.addEventListener('statechange', run);
  container.addEventListener('message', onMessage);
  return (): void => {
    worker.removeEventListener('statechange', run);
    container.removeEventListener('message', onMessage);
  };
}

/** Calls `run` once the site has answered about a newer worker. Returns the stop. */
function whenItAnswers(container: ServiceWorkerContainer, run: () => void): () => void {
  let asking: boolean = false;
  let asksLeft: number = TIMEOUT.SW_ASK_AGAIN_FOR_MS / TIMEOUT.SW_ASK_AGAIN_EVERY_MS;
  const ask = (): void => {
    if (asking || !navigator.onLine) return;
    asking = true;
    container.getRegistration()
      .then((registration: ServiceWorkerRegistration | undefined): Promise<unknown> | undefined => registration?.update())
      .then(run, (): void => undefined) // Still no answer: the next ask is what follows.
      .finally((): void => { asking = false; });
  };
  const timer: ReturnType<typeof setInterval> = setInterval((): void => {
    asksLeft -= 1;
    if (asksLeft <= 0) clearInterval(timer);
    ask();
  }, TIMEOUT.SW_ASK_AGAIN_EVERY_MS);
  window.addEventListener('online', ask);
  return (): void => {
    clearInterval(timer);
    window.removeEventListener('online', ask);
  };
}

/** Calls `goOn` once, when an attempt that ended in `failure` can be taken up again. Returns the stop. */
export function whenItCanGoOn(container: ServiceWorkerContainer, failure: Failure, goOn: () => void): () => void {
  if (failure.why === 'broken') return (): void => undefined;
  let over: boolean = false;
  const once = (): void => {
    if (over) return;
    over = true;
    stop();
    goOn();
  };
  const stop: () => void = failure.why === 'stopped' ? whenItMoves(container, failure.worker, once) : whenItAnswers(container, once);
  return (): void => { over = true; stop(); };
}
