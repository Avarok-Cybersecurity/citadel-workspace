/**
 * Which relay carries a connection, and its round trip, as the agent reported them. Loaded with
 * the chat (chat-path-copy.ts), not with the peer list on the landing path.
 */
import type { PeerPathReport } from '@/types/ice-servers';
import { CONNECTION_PATH_COPY } from './path-copy';

export const RELAY_COPY: Readonly<{ both: string; via: (label: string, region: string | null) => string; rtt: (ms: number) => string }> = {
  both: 'Relayed through both relays',
  via: (label: string, region: string | null): string => (region === null ? `Relayed via ${label}` : `Relayed via ${label} (${region})`),
  rtt: (ms: number): string => `${ms} ms round trip`,
};

/**
 * The path as the agent described it: which relay carries a TURN path ("Relayed via
 * Avarok relay 1 (US East)", "Relayed via Cloudflare TURN"), or that both peers
 * relay, falling back to the path's own name when the agent named no relay.
 */
export function routeCopy(route: PeerPathReport): string {
  if (route.path !== 'turn') return CONNECTION_PATH_COPY[route.path];
  if (route.relayed_both === true) return RELAY_COPY.both;
  const relay: PeerPathReport['relay'] = route.relay ?? null;
  return relay === null ? CONNECTION_PATH_COPY.turn : RELAY_COPY.via(relay.label, relay.region ?? null);
}

/** `routeCopy`, with the round trip after it when one was measured: for a tooltip, which has room. */
export function routeDetail(route: PeerPathReport): string {
  const rtt: number | null = route.rtt_ms ?? null;
  return rtt === null ? routeCopy(route) : `${routeCopy(route)} · ${RELAY_COPY.rtt(rtt)}`;
}
