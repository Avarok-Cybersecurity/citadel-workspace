/** The agent's report of the running tunnel's path (`VpnStatus.live`), for tests. */
import type { VpnCarrier, VpnLive, VpnView } from 'citadel-internal-service-wasm-client';

export const AGAIN_WITHIN_MS: number = 5_000;

export function reported(carrier: VpnCarrier, sinceMs: number, over: Partial<VpnLive> = {}): VpnLive {
  return { carrier, since_utc_ms: BigInt(sinceMs), rtt_ms: 23, sent_bps: 1_200_000n, received_bps: 18_400_000n, again_within_ms: AGAIN_WITHIN_MS, ...over };
}

export const NOT_KNOWN: VpnLive = { carrier: null, since_utc_ms: null, rtt_ms: null, sent_bps: null, received_bps: null, again_within_ms: AGAIN_WITHIN_MS };

/** `view` with the report; an agent that sends none leaves the field out. */
export function withLive(view: VpnView, live: VpnLive): VpnView {
  return { ...view, status: { ...view.status, live } };
}
