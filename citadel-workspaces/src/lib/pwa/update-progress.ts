/**
 * The update banner's progress (owner-approved 2026-12-14): pressed, Reload grows the banner into one
 * bar and four named steps, Download, Install, Apply and Reload.
 *
 * Never fake progress. The bar is a fraction only while Download has real bytes behind it (the
 * service worker counts what it fetches, public/precache-progress-sw.js), and full once the page is
 * reloading; Install and Apply are worker events (statechange, controllerchange), steps and never
 * percentages, so the bar is indeterminate for them and for a download nothing measured.
 *
 * Pure: the events come from the edges (apply-waiting-update.ts, the banner's press); this module
 * only folds them. Steps only go forward: a worker found already waiting ticks Download and
 * Install at once.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { formatBytes } from '@/lib/format-bytes';

export const UPDATE_STEPS = ['download', 'install', 'apply', 'reload'] as const;
export type UpdateStep = typeof UPDATE_STEPS[number];

/** How long "Updated. Reloading…" stays, the bar full, before the page goes. */
export const UPDATE_DONE_HOLD_MS: number = 600;

export interface UpdateBytes {
  readonly received: number;
  readonly total: number;
}

export type UpdateProgress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' | 'failed'; readonly step: UpdateStep; readonly bytes: UpdateBytes | null };

export type UpdateEvent =
  /** Reload (or Try again) was pressed: a failed attempt goes on from the step it stopped at. */
  | { readonly kind: 'pressed' }
  /** The worker's count of the precache download: bytes received of what this device lacked. */
  | { readonly kind: 'bytes'; readonly received: number; readonly total: number }
  | { readonly kind: 'step'; readonly step: UpdateStep }
  | { readonly kind: 'failed' };

export const UPDATE_IDLE: UpdateProgress = { kind: 'idle' };

const order = (step: UpdateStep): number => UPDATE_STEPS.indexOf(step);

export function nextUpdate(p: UpdateProgress, e: UpdateEvent): UpdateProgress {
  switch (e.kind) {
    case 'pressed':
      if (p.kind === 'idle') return { kind: 'running', step: 'download', bytes: null };
      return p.kind === 'failed' ? { ...p, kind: 'running' } : p;
    case 'bytes': {
      if (p.kind !== 'running' || p.step !== 'download') return p;
      if (!Number.isFinite(e.received) || !Number.isFinite(e.total) || e.total <= 0 || e.received < 0) return p;
      const bytes: UpdateBytes = { received: Math.min(e.received, e.total), total: e.total };
      // Every byte in: the download is done, and what is left of installing is the worker's.
      return bytes.received >= bytes.total ? { ...p, step: 'install', bytes } : { ...p, bytes };
    }
    case 'step':
      return p.kind === 'running' && order(e.step) > order(p.step) ? { ...p, step: e.step } : p;
    case 'failed':
      return p.kind === 'running' ? { ...p, kind: 'failed' } : p;
  }
}

export type StepMark = 'done' | 'now' | 'todo';

export interface UpdateView {
  readonly open: boolean;
  readonly failed: boolean;
  readonly head: string;
  /** "4.2 MB of 9.8 MB", only while bytes are counted. */
  readonly size: string | null;
  /** 0..1, or null for an indeterminate bar: never a number without bytes or a finished update behind it. */
  readonly fraction: number | null;
  readonly steps: Readonly<Record<UpdateStep, StepMark>>;
}

const HEAD: Readonly<Record<UpdateStep, string>> = {
  download: 'Downloading the update',
  install: 'Installing',
  apply: 'Applying',
  reload: 'Updated. Reloading…',
};
export const UPDATE_FAILED_HEAD: string = 'The update did not finish';

export function updateView(p: UpdateProgress): UpdateView {
  const at: number = p.kind === 'idle' ? -1 : order(p.step);
  const steps: Record<UpdateStep, StepMark> = { download: 'todo', install: 'todo', apply: 'todo', reload: 'todo' };
  for (const step of UPDATE_STEPS) steps[step] = order(step) < at ? 'done' : order(step) === at ? 'now' : 'todo';
  if (p.kind === 'idle') return { open: false, failed: false, head: HEAD.download, size: null, fraction: null, steps };
  const measured: number | null = p.bytes === null ? null : p.bytes.received / p.bytes.total;
  const counting: boolean = p.kind === 'running' && p.step === 'download' && p.bytes !== null;
  return {
    open: true,
    failed: p.kind === 'failed',
    head: p.kind === 'failed' ? UPDATE_FAILED_HEAD : HEAD[p.step],
    size: counting && p.bytes !== null ? `${formatBytes(p.bytes.received)} of ${formatBytes(p.bytes.total)}` : null,
    fraction: p.kind === 'running' && p.step === 'reload' ? 1 : p.step === 'download' || p.kind === 'failed' ? measured : null,
    steps,
  };
}

export const updateProgress: ValueStore<UpdateProgress> = createValueStore<UpdateProgress>('update-progress', UPDATE_IDLE);

export function tellUpdateProgress(e: UpdateEvent): void {
  updateProgress.set(nextUpdate(updateProgress.get(), e));
}
