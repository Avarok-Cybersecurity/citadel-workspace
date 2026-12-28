/**
 * Pressing Reload on a stale tab while the new service worker is still installing used to
 * plain-reload: only a worker already in `waiting` was handed control, so the OLD worker served
 * the OLD build, which was still stale, and the banner came straight back. On an iPhone on
 * cellular, precaching the new build takes long enough that the user pressed Reload several
 * times, each press only buying the install more time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reloadIntoTheNewWorker, type ReloadOutcome } from '../apply-waiting-update';
import { fakeContainer, type FakeContainer } from './fake-worker-container';
import { TIMEOUT } from '@/lib/timeout-constants';

describe('reloadIntoTheNewWorker', () => {
  let f: FakeContainer;
  const reload = (): void => { f.log.push('reload'); };

  beforeEach(() => {
    vi.useFakeTimers();
    f = fakeContainer();
  });
  afterEach(() => vi.useRealTimers());

  it('waits for an installing worker, activates it, and reloads once, after it takes control', async () => {
    f.deployNewBuild();
    await f.update(); // the deploy watch's checkWorker, before anyone pressed anything
    expect(f.registration.installing).not.toBeNull();

    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(TIMEOUT.SW_INSTALL_MS / 2);
    expect(f.log).toEqual(['update']); // still installing: no reload under the old worker

    f.finishInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;

    expect(f.log).toEqual(['update', 'skip-waiting', 'controllerchange', 'reload']);
  });

  it('asks for the new worker when none is installing or waiting, then waits for its install', async () => {
    f.deployNewBuild();

    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(0);
    expect(f.update).toHaveBeenCalledOnce();
    expect(f.registration.installing).not.toBeNull();
    expect(f.log).not.toContain('reload');

    f.finishInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;

    expect(f.log).toEqual(['update', 'skip-waiting', 'controllerchange', 'reload']);
  });

  it('still reloads, once, when the install never finishes', async () => {
    f.deployNewBuild();

    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(TIMEOUT.SW_INSTALL_MS);
    await done;

    expect(f.log).toEqual(['update', 'reload']);
    await vi.advanceTimersByTimeAsync(TIMEOUT.SW_INSTALL_MS);
    expect(f.log.filter((e: string): boolean => e === 'reload')).toHaveLength(1);
  });

  it('reloads without waiting when there is no newer worker to wait for', async () => {
    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(0);
    await done;

    expect(f.log).toEqual(['update', 'reload']);
  });

  it('makes one attempt however many times it is asked while that attempt is pending', async () => {
    f.deployNewBuild();

    const first: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(0);
    const second: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(0);

    f.finishInstall();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([first, second]);

    expect(f.update).toHaveBeenCalledOnce();
    expect(f.log).toEqual(['update', 'skip-waiting', 'controllerchange', 'reload']);
  });

  it('reloads when the page has no service worker at all', async () => {
    const plain: string[] = [];
    await reloadIntoTheNewWorker(undefined, (): void => { plain.push('reload'); }, 'reload');
    expect(plain).toEqual(['reload']);
  });
});
