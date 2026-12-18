/**
 * A live call on a direct path, shaped as the owner's dialog showed it (agent 0.15.30): this device,
 * the peer to one side, and the workspace server below and to the other side, where the minimap
 * sits. Only the session's connection and the direct path, nothing else. For tests and the harness.
 */
import type { Coordinate, LinkWeight, NetworkEdge, PathSelection } from 'citadel-internal-service-wasm-client';
import type { WireNode, WireTopology } from '@/lib/network-path/wire';
import { sampleLinks, sampleSelection, sampleTopology, SPEC, type Link, type SampleExtras } from './network-topology-sample';

const KEPT: ReadonlySet<string> = new Set(['srv', 'sam']);
/** Where each kept node sits instead, on the agent's ring: the peer above left, the server below right. */
const MOVED: Readonly<Record<string, Coordinate>> = {
  me: { x: 500, y: 340, z: 0 }, sam: { x: 240, y: 120, z: 1 }, srv: { x: 700, y: 560, z: 1 },
};

const key = (p: Coordinate): string => `${p.x},${p.y},${p.z}`;
const TO: ReadonlyMap<string, Coordinate> = new Map(Object.entries(MOVED).map(([id, p]: [string, Coordinate]): [string, Coordinate] => [key(SPEC[id].p), p]));
const move = (p: Coordinate): Coordinate => TO.get(key(p)) ?? p;
const moveEdge = (e: NetworkEdge<LinkWeight>): NetworkEdge<LinkWeight> => ({ ...e, from_point: move(e.from_point), to_point: move(e.to_point) });
const moveNode = (n: WireNode): WireNode => ({ ...n, ...move(n), outbound_edges: n.outbound_edges.map(moveEdge), inbound_edges: n.inbound_edges.map(moveEdge) });

/** The C2S link and the direct path to Sam, from the sample. */
export function directCallLinks(): Link[] {
  return sampleLinks().filter((l: Link): boolean => l[0] === 'me' && KEPT.has(l[1]))
    .map((l: Link): Link => [l[0], l[1], l[2], { ...l[3], routes: l[3].routes.filter((r): boolean => r[1] === 'sam' && r[3] === 1) }]);
}

export function sampleDirectCallTopology(seq: bigint, timestamp: number, extras: SampleExtras = {}): WireTopology {
  const t: WireTopology = sampleTopology(seq, timestamp, directCallLinks(), extras);
  const kept: WireNode[] = t.nodes.filter((n: WireNode): boolean => [...KEPT].some((id: string): boolean => key(SPEC[id].p) === key(n)));
  return { ...t, my_node: moveNode(t.my_node), nodes: kept.map(moveNode) };
}

/** The agent's selections for that call: both classes direct, in the moved coordinates. */
export function directCallSelections(): PathSelection[] {
  return (['unreliable', 'reliable'] as const).map((cls): PathSelection => {
    const s: PathSelection = sampleSelection('sam', cls, 'direct', [], false);
    return { ...s, peer: move(s.peer), hops: s.hops.map(move) };
  });
}
