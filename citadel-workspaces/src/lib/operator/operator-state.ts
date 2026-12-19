/**
 * What the operator dashboard shows for each answer it gets (pure: the hook in
 * components/operator/use-operator-dashboard.ts does the asking and the clock).
 *
 * Anything that is not a readable answer from a configured control plane reads as "not
 * available": the agent without the key, a control plane without the public key (its uniform
 * 404), and no agent at all look the same, so the page reveals nothing about which it was.
 */
import type { OperatorOutcome } from './operator-port';
import { readLive, readSnapshot, retryAfterMs, type OperatorLive, type OperatorSnapshot, type Read } from './operator-model';

export type DashboardView =
  | { readonly kind: 'checking' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed'; readonly why: string }
  | { readonly kind: 'ready'; readonly snapshot: OperatorSnapshot };

export type FetchView =
  | { readonly kind: 'idle' }
  | { readonly kind: 'fetching' }
  | { readonly kind: 'fetched'; readonly live: OperatorLive }
  /** `until_ms` is null when the control plane did not say how long to wait. */
  | { readonly kind: 'rate-limited'; readonly until_ms: number | null }
  | { readonly kind: 'failed'; readonly why: string };

/** Whether the agent's answer to Probe says this device may read the dashboard at all. */
export const probeAdmits = (outcome: OperatorOutcome): boolean => outcome.kind === 'answer' && outcome.status === 200;

export function viewOfSnapshot(outcome: OperatorOutcome): DashboardView {
  if (outcome.kind === 'refused') {
    return outcome.refusal === 'Unreachable' ? { kind: 'failed', why: 'The control plane could not be reached.' } : { kind: 'unavailable' };
  }
  if (outcome.status === 404) return { kind: 'unavailable' };
  if (outcome.status !== 200) return { kind: 'failed', why: `The control plane answered ${outcome.status}.` };
  const read: Read<OperatorSnapshot> = readSnapshot(outcome.body);
  return read.ok ? { kind: 'ready', snapshot: read.value } : { kind: 'failed', why: `The snapshot could not be read: ${read.why}.` };
}

export function viewOfFetch(outcome: OperatorOutcome, nowMs: number): FetchView {
  if (outcome.kind === 'refused') {
    return { kind: 'failed', why: outcome.refusal === 'Unreachable' ? 'The control plane could not be reached.' : 'Live figures are not available.' };
  }
  if (outcome.status === 429) {
    const wait: number | null = retryAfterMs(outcome.body);
    return { kind: 'rate-limited', until_ms: wait === null ? null : nowMs + wait };
  }
  if (outcome.status !== 200) return { kind: 'failed', why: `The control plane answered ${outcome.status}.` };
  const read: Read<OperatorLive> = readLive(outcome.body);
  return read.ok ? { kind: 'fetched', live: read.value } : { kind: 'failed', why: `The live figures could not be read: ${read.why}.` };
}

const pad = (n: number): string => String(n).padStart(2, '0');
const MONTHS: readonly string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "13:00 UTC", with the day ("13:00 UTC, 17 Dec") when it is not today in UTC. */
export function utcTime(ms: number, nowMs: number): string {
  const at: Date = new Date(ms);
  const time: string = `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC`;
  return at.toISOString().slice(0, 10) === new Date(nowMs).toISOString().slice(0, 10)
    ? time
    : `${time}, ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
}

/** "2h 05m" for an active-seconds count. */
export function duration(seconds: number): string {
  const s: number = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const h: number = Math.floor(s / 3600);
  const m: number = Math.floor((s % 3600) / 60);
  return h === 0 ? `${m}m` : `${h}h ${pad(m)}m`;
}
