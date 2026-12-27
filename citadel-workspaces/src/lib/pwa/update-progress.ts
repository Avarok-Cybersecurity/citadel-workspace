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

/** The agent's part of an update: the version it is being brought to, and whether the page reloads after. */
export interface AgentPart {
  readonly version: string;
  readonly state: 'installing' | 'installed';
  /** False when only the agent updates: there is no page build to step through, and no reload. */
  readonly pageToo: boolean;
}

export type UpdateProgress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' | 'failed'; readonly step: UpdateStep; readonly bytes: UpdateBytes | null; readonly agent?: AgentPart; readonly why?: string; readonly unseen?: true }
  /** Only the agent was updated, and it is back: said briefly, then put away (`reset`). */
  | { readonly kind: 'done'; readonly agent: string };

export type UpdateEvent =
  /**
   * Reload (or Try again) was pressed: a failed attempt goes on from the step it stopped at.
   * `unseen`: nobody pressed and nobody is shown it (the silent update); it is followed only for its outcome.
   */
  | { readonly kind: 'pressed'; readonly unseen?: true }
  /** The worker's count of the precache download: bytes received of what this device lacked. */
  | { readonly kind: 'bytes'; readonly received: number; readonly total: number }
  | { readonly kind: 'step'; readonly step: UpdateStep }
  /** `why`: the agent's own words for an install that did not happen; absent for the page's. */
  | { readonly kind: 'failed'; readonly why?: string }
  /** The same press also brings the agent to `version` (lib/update/run-update.ts), before the page's part. */
  | { readonly kind: 'agent'; readonly version: string; readonly pageToo: boolean }
  /** The agent came back as that version: the page's part follows, or with none, the update is done. */
  | { readonly kind: 'agent-installed' }
  /** Put the outcome away (after `done`), or an attempt nobody was shown (a silent update that failed). */
  | { readonly kind: 'reset' };

export const UPDATE_IDLE: UpdateProgress = { kind: 'idle' };

const order = (step: UpdateStep): number => UPDATE_STEPS.indexOf(step);

export function nextUpdate(p: UpdateProgress, e: UpdateEvent): UpdateProgress {
  switch (e.kind) {
    case 'pressed':
      if (p.kind === 'idle' || p.kind === 'done') return e.unseen ? { kind: 'running', step: 'download', bytes: null, unseen: true } : { kind: 'running', step: 'download', bytes: null };
      // Try again goes on from the step it stopped at; the agent's part is asked anew by the run.
      return p.kind === 'failed' ? { kind: 'running', step: p.step, bytes: p.bytes } : p;
    case 'agent':
      return p.kind === 'running' ? { ...p, agent: { version: e.version, state: 'installing', pageToo: e.pageToo } } : p;
    case 'agent-installed':
      if (p.kind !== 'running' || p.agent === undefined) return p;
      return p.agent.pageToo ? { ...p, agent: { ...p.agent, state: 'installed' } } : { kind: 'done', agent: p.agent.version };
    case 'reset':
      return UPDATE_IDLE;
    case 'bytes': {
      if (p.kind !== 'running' || p.step !== 'download') return p;
      if (!Number.isFinite(e.received) || !Number.isFinite(e.total) || e.total <= 0 || e.received < 0) return p;
      // A second try downloads only what the first did not keep: what was kept counts as received.
      const kept: number = p.bytes !== null && p.bytes.total > e.total ? p.bytes.total - e.total : 0;
      const bytes: UpdateBytes = { received: kept + Math.min(e.received, e.total), total: kept + e.total };
      // Every byte in: the download is done, and what is left of installing is the worker's.
      return bytes.received >= bytes.total ? { ...p, step: 'install', bytes } : { ...p, bytes };
    }
    case 'step':
      return p.kind === 'running' && order(e.step) > order(p.step) ? { ...p, step: e.step } : p;
    case 'failed':
      if (p.kind !== 'running') return p;
      return e.why === undefined ? { ...p, kind: 'failed' } : { ...p, kind: 'failed', why: e.why };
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
  /** False while only the agent updates: the four steps are the page's. */
  readonly showSteps: boolean;
  /** Why it failed, when the agent said; null for the page's own failure, which has its standing line. */
  readonly why: string | null;
  /** The agent-only update is finished: the last thing said before the banner goes. */
  readonly done: boolean;
}

const HEAD: Readonly<Record<UpdateStep, string>> = {
  download: 'Downloading the update',
  install: 'Installing',
  apply: 'Applying',
  reload: 'Updated. Reloading…',
};
export const UPDATE_FAILED_HEAD: string = 'The update did not finish';
export const agentUpdatingHead = (version: string): string => `Updating Citadel Agent to ${version}`;
export const agentInstalledHead = (version: string): string => `Citadel Agent ${version} is installed`;

export function updateView(p: UpdateProgress): UpdateView {
  const at: number = p.kind === 'idle' || p.kind === 'done' ? -1 : order(p.step);
  const steps: Record<UpdateStep, StepMark> = { download: 'todo', install: 'todo', apply: 'todo', reload: 'todo' };
  for (const step of UPDATE_STEPS) steps[step] = order(step) < at ? 'done' : order(step) === at ? 'now' : 'todo';
  const rest = { showSteps: true, why: null, done: false } as const;
  if (p.kind === 'idle') return { open: false, failed: false, head: HEAD.download, size: null, fraction: null, steps, ...rest };
  if (p.kind === 'done') return { open: true, failed: false, head: agentInstalledHead(p.agent), size: null, fraction: 1, steps, ...rest, showSteps: false, done: true };
  const installing: AgentPart | null = p.agent !== undefined && p.agent.state === 'installing' ? p.agent : null;
  const measured: number | null = p.bytes === null ? null : p.bytes.received / p.bytes.total;
  const counting: boolean = p.kind === 'running' && p.step === 'download' && p.bytes !== null;
  return {
    open: true,
    failed: p.kind === 'failed',
    head: p.kind === 'failed' ? UPDATE_FAILED_HEAD : installing !== null ? agentUpdatingHead(installing.version) : HEAD[p.step],
    size: counting && p.bytes !== null ? `${formatBytes(p.bytes.received)} of ${formatBytes(p.bytes.total)}` : null,
    fraction: p.kind === 'running' && p.step === 'reload' ? 1 : p.step === 'download' || p.kind === 'failed' ? measured : null,
    steps,
    showSteps: p.agent === undefined || p.agent.pageToo,
    why: p.kind === 'failed' ? p.why ?? null : null,
    done: false,
  };
}

/** An attempt somebody is shown: a press under way, failed or just finished. Not the silent update's. */
export function updateIsShown(p: UpdateProgress): boolean {
  return p.kind === 'done' || (p.kind !== 'idle' && p.unseen !== true);
}

export const updateProgress: ValueStore<UpdateProgress> = createValueStore<UpdateProgress>('update-progress', UPDATE_IDLE);

export function tellUpdateProgress(e: UpdateEvent): void {
  updateProgress.set(nextUpdate(updateProgress.get(), e));
}
