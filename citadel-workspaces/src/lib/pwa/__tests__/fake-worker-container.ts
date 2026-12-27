/**
 * A page-side ServiceWorkerContainer for unit tests, with the lifecycle a browser runs:
 * update() finds a new worker (installing), it finishes installing (waiting), SKIP_WAITING
 * activates it and `controllerchange` fires. Each step is driven by the test, so a test can
 * press Reload in between.
 *
 * Mocked, and why: there is no service worker in jsdom. scripts/check-pwa-update.mjs runs the
 * same accept path against the real built worker in Chromium.
 */
import { vi, type Mock } from 'vitest';

export interface FakeWorker {
  readonly worker: ServiceWorker;
  readonly posted: unknown[];
  /** Move to `state`, as the browser would, and fire `statechange`. */
  become: (state: ServiceWorkerState) => void;
}

export interface FakeContainer {
  readonly container: ServiceWorkerContainer;
  readonly registration: { installing: ServiceWorker | null; waiting: ServiceWorker | null };
  readonly update: Mock<() => Promise<void>>;
  /** What happened, in order: 'update', 'skip-waiting', 'controllerchange'. */
  readonly log: string[];
  /** The line to the site; while it is down, update() is not answered with a new worker but fails. */
  readonly line: { down: boolean };
  /** How long the browser takes to hand control over after SKIP_WAITING; 0 until a test says. */
  readonly handOver: { afterMs: number };
  /** A new build appears on the next update(): installing, until the test finishes it. */
  deployNewBuild: () => FakeWorker;
  /** The installing worker finishes installing and becomes `waiting`. */
  finishInstall: () => void;
  /** The installing worker's install fails: it becomes `redundant`, as after a failed precache fetch. The build is still out: update() finds it again. */
  failInstall: () => void;
  /** A message from a worker to this page, as `client.postMessage` delivers it to the container. */
  postFromWorker: (data: unknown) => void;
}

function fakeWorker(state: ServiceWorkerState, onMessage: (message: unknown) => void): FakeWorker {
  const target: EventTarget = new EventTarget();
  const posted: unknown[] = [];
  const worker: { state: ServiceWorkerState } & EventTarget = Object.assign(target, {
    state,
    postMessage: (message: unknown): void => { posted.push(message); onMessage(message); },
  });
  return {
    worker: worker as unknown as ServiceWorker,
    posted,
    become: (next: ServiceWorkerState): void => {
      worker.state = next;
      target.dispatchEvent(new Event('statechange'));
    },
  };
}

export function fakeContainer(): FakeContainer {
  const target: EventTarget = new EventTarget();
  const log: string[] = [];
  const line: FakeContainer['line'] = { down: false };
  const handOver: FakeContainer['handOver'] = { afterMs: 0 };
  const registration: FakeContainer['registration'] = { installing: null, waiting: null };
  let next: FakeWorker | null = null;
  let current: FakeWorker | null = null;

  const onMessage = (message: unknown): void => {
    if ((message as { type?: string } | null)?.type !== 'SKIP_WAITING' || current === null) return;
    log.push('skip-waiting');
    const activating: FakeWorker = current;
    // Activation is asynchronous in a browser: the page hears about it a task later.
    setTimeout((): void => {
      registration.waiting = null;
      activating.become('activated');
      log.push('controllerchange');
      target.dispatchEvent(new Event('controllerchange'));
    }, handOver.afterMs);
  };

  const update: Mock<() => Promise<void>> = vi.fn(async (): Promise<void> => {
    log.push('update');
    if (line.down) throw new TypeError('Failed to update a ServiceWorker');
    if (next === null) return;
    // As the spec's Install algorithm: `installing` is set before update() resolves.
    current = next;
    next = null;
    registration.installing = current.worker;
  });

  const container: unknown = {
    controller: {},
    // Live, as a real registration is: read after update() or a state change, not a snapshot.
    getRegistration: async (): Promise<unknown> => ({
      get installing(): ServiceWorker | null { return registration.installing; },
      get waiting(): ServiceWorker | null { return registration.waiting; },
      update,
    }),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };

  return {
    container: container as ServiceWorkerContainer,
    registration,
    update,
    log,
    handOver,
    line,
    deployNewBuild: (): FakeWorker => {
      next = fakeWorker('installing', onMessage);
      return next;
    },
    finishInstall: (): void => {
      if (current === null) throw new Error('nothing is installing');
      registration.installing = null;
      registration.waiting = current.worker;
      current.become('installed');
    },
    failInstall: (): void => {
      if (current === null) throw new Error('nothing is installing');
      registration.installing = null;
      const discarded: FakeWorker = current;
      current = null;
      next = fakeWorker('installing', onMessage);
      discarded.become('redundant');
    },
    postFromWorker: (data: unknown): void => { target.dispatchEvent(new MessageEvent('message', { data })); },
  };
}
