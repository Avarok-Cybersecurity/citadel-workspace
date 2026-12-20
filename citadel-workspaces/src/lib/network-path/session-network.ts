/**
 * The app's one network path store, and the reads its screens make of it: the dialog's graph and
 * choices for a session, and the measured round trip to each relay for Settings → Network.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { warnLog } from '@/lib/debug-config';
import { NetworkPathStore, type SessionNetwork } from './store';
import type { GraphNode, TopologyGraph } from './model';
import { relayLookups, type RelayLookup } from '@/lib/ice-servers/relay-lookups';

export const networkPathStore: NetworkPathStore = new NetworkPathStore((cid: bigint, error: unknown): void => {
  warnLog('NetworkPath', `a network graph for session ${cid.toString().slice(0, 8)}… was refused; the last one stays`, error);
});

export function useSessionNetwork(cid: bigint | null): SessionNetwork {
  const read: () => SessionNetwork = useCallback((): SessionNetwork => networkPathStore.get(cid), [cid]);
  return useSyncExternalStore((listener: () => void): (() => void) => networkPathStore.subscribe(listener), read, read);
}

/** Round trip from this device to each relay it measures, by the relay's label. */
export function relayRtts(graph: TopologyGraph | null): ReadonlyMap<string, number> {
  const out: Map<string, number> = new Map();
  if (graph === null) return out;
  for (const e of graph.edges.values()) {
    const far: string | null = e.source === graph.meId ? e.target : e.target === graph.meId ? e.source : null;
    if (far === null || e.state === 'failed') continue;
    const node: GraphNode | undefined = graph.nodes.get(far);
    const rtt: number | null = e.metrics.rttMs;
    if (node === undefined || rtt === null || (node.kind !== 'transformer' && node.kind !== 'turn_relay')) continue;
    const best: number | undefined = out.get(node.label);
    if (best === undefined || rtt < best) out.set(node.label, rtt);
  }
  return out;
}

/** The relay round trips of a session, as they change. */
export function useRelayRtts(cid: bigint | null): ReadonlyMap<string, number> {
  return relayRtts(useSessionNetwork(cid).graph);
}

/** The session's last relay lookup, as it changes. */
export function useRelayLookup(cid: bigint | null): RelayLookup | null {
  const read: () => RelayLookup | null = useCallback((): RelayLookup | null => relayLookups.get(cid), [cid]);
  return useSyncExternalStore((listener: () => void): (() => void) => relayLookups.subscribe(listener), read, read);
}
