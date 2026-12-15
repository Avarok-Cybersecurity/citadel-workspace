/**
 * The update banner's progress (lib/pwa/update-progress.ts) never makes progress up: the bar is a
 * fraction only for a download with real bytes behind it, or full once the page reloads. Install
 * and Apply are steps, never percentages. Steps only go forward, and a failure goes on from where
 * it stopped. Pure: no mocks.
 */
import { describe, expect, it } from 'vitest';
import { nextUpdate, updateView, UPDATE_IDLE, UPDATE_FAILED_HEAD, type UpdateEvent, type UpdateProgress, type UpdateView } from '../update-progress';

const run = (...events: UpdateEvent[]): UpdateProgress => events.reduce(nextUpdate, UPDATE_IDLE);
const view = (...events: UpdateEvent[]): UpdateView => updateView(run(...events));

describe('the update banner’s progress', () => {
  it('is closed until Reload is pressed, and ignores the worker until then', () => {
    expect(view().open).toBe(false);
    expect(run({ kind: 'step', step: 'apply' }, { kind: 'bytes', received: 5, total: 10 }, { kind: 'failed' })).toEqual(UPDATE_IDLE);
  });

  it('pressed, opens on Download with an indeterminate bar: nothing measured yet', () => {
    const v: UpdateView = view({ kind: 'pressed' });
    expect(v).toMatchObject({ open: true, failed: false, head: 'Downloading the update', size: null, fraction: null });
    expect(v.steps).toEqual({ download: 'now', install: 'todo', apply: 'todo', reload: 'todo' });
  });

  it('measures the download only in the worker’s real bytes', () => {
    const v: UpdateView = view({ kind: 'pressed' }, { kind: 'bytes', received: 4_404_019, total: 10_276_044 });
    expect(v.fraction).toBeCloseTo(4_404_019 / 10_276_044, 6);
    expect(v.size).toBe('4.2 MB of 9.8 MB');
  });

  it('never shows a fraction for Install or Apply, which are steps', () => {
    for (const step of ['install', 'apply'] as const) {
      const v: UpdateView = view({ kind: 'pressed' }, { kind: 'bytes', received: 3, total: 10 }, { kind: 'step', step });
      expect(v.fraction).toBeNull();
      expect(v.size).toBeNull();
    }
  });

  it('with every byte in, moves on to Install', () => {
    expect(run({ kind: 'pressed' }, { kind: 'bytes', received: 10, total: 10 })).toMatchObject({ step: 'install' });
  });

  it('takes no byte count that is not one', () => {
    const before: UpdateProgress = run({ kind: 'pressed' });
    for (const [received, total] of [[1, 0], [-1, 10], [Number.NaN, 10], [1, Number.POSITIVE_INFINITY]]) {
      expect(nextUpdate(before, { kind: 'bytes', received, total })).toBe(before);
    }
  });

  it('a worker found already waiting ticks Download and Install at once', () => {
    expect(view({ kind: 'pressed' }, { kind: 'step', step: 'apply' }).steps).toEqual({ download: 'done', install: 'done', apply: 'now', reload: 'todo' });
  });

  it('only goes forward', () => {
    expect(run({ kind: 'pressed' }, { kind: 'step', step: 'apply' }, { kind: 'step', step: 'install' })).toMatchObject({ step: 'apply' });
  });

  it('reloading, says so with the bar full', () => {
    expect(view({ kind: 'pressed' }, { kind: 'step', step: 'reload' })).toMatchObject({ head: 'Updated. Reloading…', fraction: 1 });
  });

  it('failed, says so, keeps what was measured, and Try again goes on from the same step', () => {
    const failed: UpdateView = view({ kind: 'pressed' }, { kind: 'bytes', received: 46, total: 100 }, { kind: 'failed' });
    expect(failed).toMatchObject({ open: true, failed: true, head: UPDATE_FAILED_HEAD, fraction: 0.46, size: null });
    expect(run({ kind: 'pressed' }, { kind: 'step', step: 'install' }, { kind: 'failed' }, { kind: 'pressed' })).toMatchObject({ kind: 'running', step: 'install' });
  });
});
