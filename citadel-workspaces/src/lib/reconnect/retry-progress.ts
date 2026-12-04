/**
 * The agent's numbered retries of this session's account-wide links, for the connection strip:
 * which attempt failed and when the next is due (a countdown), until the agent says how the
 * attempts ended.
 *
 * The agent reports them as a `SupervisorNotification` carrying `retrying`, `attempt` and
 * `next_retry_ms` (agent `kernel/retry_notice.rs`): the protocol reattaching the server link
 * (`ServerLink`), the agent signing the session in again (`ServerSignIn`), and the agent's watch
 * for network changes (`NetworkWatch`). A relayed peer's direct-route retries are per peer and
 * stay with the chat's path label (lib/agent-supervisor/status.ts).
 *
 * Pure: the clock is passed in, and the store is set by retry-watch.ts.
 */
import type { RetryTarget, SupervisorState } from 'citadel-workspace-client-ts';
import { SUPERVISOR_NOTIFICATION } from '@/types/agent-supervisor';
import { createValueStore, type ValueStore } from '@/lib/value-store';

export type AccountRetryTarget = Exclude<RetryTarget, 'DirectRoute'>;

const ACCOUNT_TARGETS: readonly AccountRetryTarget[] = ['ServerSignIn', 'ServerLink', 'NetworkWatch'];

export interface RetryNotice {
  cid: bigint;
  target: AccountRetryTarget;
  attempt: number;
  state: SupervisorState;
  /** Milliseconds from receipt until the next attempt; null when none is due. */
  nextRetryMs: number | null;
}

export interface RetryProgress {
  target: AccountRetryTarget;
  /** The attempt that did not succeed. */
  attempt: number;
  /** When the next attempt is due, in epoch ms; null when none is due. */
  nextAt: number | null;
}

/** At most one retry per target; the strip shows the most pressing (`shownRetry`). */
export type RetryState = { readonly [K in AccountRetryTarget]: RetryProgress | null };

export const NO_RETRIES: RetryState = { ServerSignIn: null, ServerLink: null, NetworkWatch: null };

interface RetryWords {
  lead: string;
  /** The next attempt, as in "next try in 8s". */
  next: string;
  /** The attempt starting, as in "trying again now". */
  again: string;
  announce: (attempt: number) => string;
}

/** Keyed by every target, so a new one does not compile until it has its own words. */
const WORDS: { readonly [K in AccountRetryTarget]: RetryWords } = {
  ServerSignIn: { lead: 'Reconnecting', next: 'try', again: 'trying', announce: (n: number): string => `Reconnecting, attempt ${n}.` },
  ServerLink: { lead: 'Reconnecting', next: 'try', again: 'trying', announce: (n: number): string => `Reconnecting, attempt ${n}.` },
  NetworkWatch: {
    lead: 'Network changes may be noticed late',
    next: 'check',
    again: 'checking',
    announce: (n: number): string => `Network changes may be noticed late. Attempt ${n}.`,
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAccountTarget(value: unknown): value is AccountRetryTarget {
  return typeof value === 'string' && (ACCOUNT_TARGETS as readonly string[]).includes(value);
}

/** The account-wide retry a wire message reports; null for anything else, including a malformed one. */
export function readRetryNotice(message: unknown): RetryNotice | null {
  const unwrapped: unknown = isRecord(message) && isRecord(message.Response) ? message.Response : message;
  if (!isRecord(unwrapped)) return null;
  const body: unknown = unwrapped[SUPERVISOR_NOTIFICATION];
  if (!isRecord(body)) return null;
  // serde-wasm-bindgen hands a Rust None to JavaScript as undefined, not null.
  const next: unknown = body.next_retry_ms ?? null;
  if (typeof body.cid !== 'bigint' || !isAccountTarget(body.retrying)) return null;
  if (typeof body.attempt !== 'number' || typeof body.state !== 'string') return null;
  if (next !== null && typeof next !== 'number') return null;
  return { cid: body.cid, target: body.retrying, attempt: body.attempt, state: body.state as SupervisorState, nextRetryMs: next };
}

/** `state` with `notice` applied at `now`: a failed attempt is shown; any ending clears its target. */
export function applyRetryNotice(state: RetryState, notice: RetryNotice, now: number): RetryState {
  const progress: RetryProgress | null = notice.state === 'Degraded'
    ? { target: notice.target, attempt: notice.attempt, nextAt: notice.nextRetryMs === null ? null : now + notice.nextRetryMs }
    : null;
  return { ...state, [notice.target]: progress };
}

/** The retry the strip shows: the session's own link before the network watch. */
export function shownRetry(state: RetryState): RetryProgress | null {
  for (const target of ACCOUNT_TARGETS) {
    const progress: RetryProgress | null = state[target];
    if (progress !== null) return progress;
  }
  return null;
}

/** Whole seconds until `nextAt`, rounded up; 0 once it has passed. */
export function secondsLeft(nextAt: number, now: number): number {
  return Math.max(0, Math.ceil((nextAt - now) / 1000));
}

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes: number = Math.floor(seconds / 60);
  const rest: number = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

/** What the strip reads, recomputed each second while a countdown runs. */
export function retryCopy(progress: RetryProgress, now: number): string {
  const words: RetryWords = WORDS[progress.target];
  if (progress.nextAt === null) return `${words.lead} (attempt ${progress.attempt})`;
  const left: number = secondsLeft(progress.nextAt, now);
  if (left === 0) return `${words.lead} (attempt ${progress.attempt}, ${words.again} again now)`;
  return `${words.lead} (attempt ${progress.attempt}, next ${words.next} in ${duration(left)})`;
}

/** What a screen reader is told: once per attempt, never per countdown tick. */
export function retryAnnouncement(progress: RetryProgress): string {
  return WORDS[progress.target].announce(progress.attempt);
}

/** This tab's own session's retries. */
export const retryProgress: ValueStore<RetryState> = createValueStore<RetryState>('retry-progress', NO_RETRIES);
