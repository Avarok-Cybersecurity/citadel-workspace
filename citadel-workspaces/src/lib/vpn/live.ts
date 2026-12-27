/**
 * What the path card may say (10 §10.5): the path the agent reported for the running tunnel, or
 * why there is none to show. Pure. A path is never inferred: a missing, empty or unfamiliar
 * carrier is "not known", and a report that is out of date is no report.
 */
import type { VpnLive, VpnState, VpnStatus } from 'citadel-internal-service-wasm-client';

export type Carrier = { kind: 'direct' } | { kind: 'contact'; cid: bigint | null } | { kind: 'relay' };

export interface ReportedPath {
  shown: 'path';
  carrier: Carrier;
  sinceMs: number | null;
  rttMs: number | null;
  rates: { sentBps: number; receivedBps: number } | null;
}

/** Why no path is drawn; `preview` draws the server that would be used. */
export type NoPath = 'preview' | 'down' | 'unknown' | 'unreported' | 'stopped';
export type LivePath = ReportedPath | { shown: NoPath };

/** How many intervals may pass without a report before the last one is out of date. */
const MISSED_REPORTS: number = 3;

/** The agent's report; null from an agent that sends none. */
export function liveOf(status: VpnStatus): VpnLive | null {
  return status.live ?? null;
}

/** How long a report stands; null where there is none, or it does not say when the next one comes. */
export function standsForMs(status: VpnStatus): number | null {
  const again: unknown = liveOf(status)?.again_within_ms;
  return typeof again === 'number' ? again * MISSED_REPORTS : null;
}

function has<K extends string>(value: unknown, key: K): value is Record<K, Record<string, unknown>> {
  return typeof value === 'object' && value !== null && key in value && typeof (value as Record<string, unknown>)[key] === 'object' && (value as Record<string, unknown>)[key] !== null;
}

/** The wire's carrier, which may be one a newer agent knows and this page does not. */
export function carrierOf(value: unknown): Carrier | null {
  if (value === 'Direct') return { kind: 'direct' };
  if (has(value, 'Contact')) return { kind: 'contact', cid: typeof value.Contact.cid === 'bigint' ? value.Contact.cid : null };
  return has(value, 'Relay') ? { kind: 'relay' } : null;
}

/** Two reports of one path: another relay is the same path, another contact is not. */
export function samePath(a: Carrier, b: Carrier): boolean {
  return a.kind === b.kind && (a.kind !== 'contact' || b.kind !== 'contact' || a.cid === b.cid);
}

const number = (value: bigint | number | null | undefined): number | null => (value == null ? null : Number(value));

const isPaused = (state: VpnState): boolean => typeof state === 'object' && 'Paused' in state;

export function livePath(status: VpnStatus, standing: boolean): LivePath {
  if (status.state === 'Off' || isPaused(status.state)) return { shown: 'preview' };
  if (status.state !== 'Connected') return { shown: 'down' };
  const live: VpnLive | null = liveOf(status);
  if (live === null) return { shown: 'unreported' };
  if (!standing) return { shown: 'stopped' };
  const carrier: Carrier | null = carrierOf(live.carrier);
  if (carrier === null || standsForMs(status) === null) return { shown: 'unknown' };
  const sentBps: number | null = number(live.sent_bps);
  const receivedBps: number | null = number(live.received_bps);
  return {
    shown: 'path', carrier, sinceMs: number(live.since_utc_ms), rttMs: number(live.rtt_ms),
    rates: sentBps === null || receivedBps === null ? null : { sentBps, receivedBps },
  };
}
