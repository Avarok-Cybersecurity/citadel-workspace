/**
 * The banner's steps come from the worker, not a clock (apply-waiting-update.ts): its byte counts
 * while it downloads, `installed`, then `controllerchange`. A worker already waiting ticks Download
 * and Install at once. From the banner (`report`), a failed install says so and does not reload
 * under the old worker, which would only serve the old build again; the crashed build's boundary
 * (`reload`) still reloads.
 *
 * The service worker container is a stand-in (fake-worker-container.ts): jsdom has none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyWaitingUpdate, reloadIntoTheNewWorker, type ReloadOutcome } from '../apply-waiting-update';
import { PRECACHE_PROGRESS_MESSAGE } from '../precache-count';
import { tellUpdateProgress, updateProgress, updateView, UPDATE_IDLE, type UpdateView } from '../update-progress';
import { fakeContainer, type FakeContainer } from './fake-worker-container';

const shown = (): UpdateView => updateView(updateProgress.get());

describe('the update banner’s steps', () => {
  let f: FakeContainer;
  const reload = (): void => { f.log.push('reload'); };

  beforeEach(() => {
    vi.useFakeTimers();
    f = fakeContainer();
    updateProgress.set(UPDATE_IDLE);
    tellUpdateProgress({ kind: 'pressed' });
  });
  afterEach(() => vi.useRealTimers());

  it('counts the download in the worker’s bytes, then follows installed and controllerchange', async () => {
    f.deployNewBuild();
    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'report');
    await vi.advanceTimersByTimeAsync(0);
    f.postFromWorker({ type: PRECACHE_PROGRESS_MESSAGE, received: 2_000_000, total: 8_000_000 });
    expect(shown()).toMatchObject({ fraction: 0.25, size: '1.9 MB of 7.6 MB' });
    expect(shown().steps.download).toBe('now');

    f.finishInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(shown()).toMatchObject({ head: 'Updated. Reloading…', fraction: 1 });
    expect(f.log).toEqual(['update', 'skip-waiting', 'controllerchange', 'reload']);
  });

  it('ignores what is not the worker’s count', async () => {
    f.deployNewBuild();
    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'report');
    await vi.advanceTimersByTimeAsync(0);
    f.postFromWorker({ type: 'SOMETHING_ELSE', received: 5, total: 10 });
    f.postFromWorker('CITADEL_PRECACHE_PROGRESS');
    expect(shown().fraction).toBeNull();
    f.finishInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;
  });

  it('a worker already waiting: Download and Install ticked at once', async () => {
    f.deployNewBuild();
    await f.update();
    f.finishInstall();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: f.container });
    const tookControl: Promise<boolean> = applyWaitingUpdate();
    await vi.advanceTimersByTimeAsync(0);
    await expect(tookControl).resolves.toBe(true);
    expect(shown().steps).toEqual({ download: 'done', install: 'done', apply: 'done', reload: 'now' });
  });

  it('from the banner, a failed install says so and does not reload under the old worker', async () => {
    f.deployNewBuild();
    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'report');
    await vi.advanceTimersByTimeAsync(0);
    f.postFromWorker({ type: PRECACHE_PROGRESS_MESSAGE, received: 3, total: 10 });
    f.failInstall();
    await vi.advanceTimersByTimeAsync(0); // asked for once more by itself
    f.failInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(shown()).toMatchObject({ failed: true, fraction: 0.3 });
    expect(f.log).not.toContain('reload');
  });

  it('from the crashed build’s boundary, a failed install still reloads', async () => {
    f.deployNewBuild();
    const done: Promise<ReloadOutcome> = reloadIntoTheNewWorker(f.container, reload, 'reload');
    await vi.advanceTimersByTimeAsync(0);
    f.failInstall();
    await vi.advanceTimersByTimeAsync(0); // asked for once more by itself
    f.failInstall();
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(f.log).toContain('reload');
  });

  it('with no newer worker to wait for, reloads', async () => {
    await reloadIntoTheNewWorker(f.container, reload, 'report');
    expect(f.log).toEqual(['update', 'reload']);
  });
});
