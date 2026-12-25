/**
 * The VPN class's own pair of limits on a volunteer's connection (10 §10.8, 08 §8.4): in all and
 * for any one person, each Unlimited or a value, never a blank field. Shown in Mbit/s and sent in
 * kbit/s, as the agent takes it. Pure.
 */
import type { Bound, VpnRelayLimits } from 'citadel-internal-service-wasm-client';
import { VOLUNTEER_VPN_COPY } from './copy';

export interface BoundDraft { unlimited: boolean; mbps: string }
export interface RelayLimitsDraft { total: BoundDraft; perPeer: BoundDraft }

const KBPS_PER_MBPS: number = 1_000;

function boundDraft(b: Bound<number>): BoundDraft {
  return b === 'Unlimited' ? { unlimited: true, mbps: '' } : { unlimited: false, mbps: String(b.AtMost / KBPS_PER_MBPS) };
}

export function relayLimitsDraft(l: VpnRelayLimits): RelayLimitsDraft {
  return { total: boundDraft(l.bandwidth_kbps.total), perPeer: boundDraft(l.bandwidth_kbps.per_peer) };
}

/** Changes exactly when the held limits do. */
export function relayLimitsKey(l: VpnRelayLimits): string {
  const part = (b: Bound<number>): string => (b === 'Unlimited' ? 'u' : String(b.AtMost));
  return `${part(l.bandwidth_kbps.total)}/${part(l.bandwidth_kbps.per_peer)}`;
}

type Read = { ok: true; bound: Bound<number> } | { ok: false };

function read(d: BoundDraft): Read {
  if (d.unlimited) return { ok: true, bound: 'Unlimited' };
  const kbps: number = Math.round(Number(d.mbps) * KBPS_PER_MBPS);
  return d.mbps.trim() !== '' && Number.isFinite(kbps) && kbps >= 1 ? { ok: true, bound: { AtMost: kbps } } : { ok: false };
}

export type RelayLimitsCheck =
  | { ok: true; limits: VpnRelayLimits }
  | { ok: false; field: 'total' | 'perPeer'; message: string };

export function checkRelayLimits(d: RelayLimitsDraft): RelayLimitsCheck {
  const total: Read = read(d.total);
  if (!total.ok) return { ok: false, field: 'total', message: VOLUNTEER_VPN_COPY.invalid };
  const perPeer: Read = read(d.perPeer);
  if (!perPeer.ok) return { ok: false, field: 'perPeer', message: VOLUNTEER_VPN_COPY.invalid };
  const t: Bound<number> = total.bound;
  const p: Bound<number> = perPeer.bound;
  if (t !== 'Unlimited' && (p === 'Unlimited' || p.AtMost > t.AtMost)) {
    return { ok: false, field: 'perPeer', message: VOLUNTEER_VPN_COPY.perPeerAboveTotal };
  }
  return { ok: true, limits: { bandwidth_kbps: { total: t, per_peer: p } } };
}
