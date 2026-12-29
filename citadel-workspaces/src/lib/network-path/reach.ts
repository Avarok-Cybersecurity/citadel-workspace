/**
 * How a node is reached, as the card's tag says it. A device (this one, a peer, a volunteer) sits
 * behind whatever NAT its connection attempts measured. The workspace server and every relay are
 * dialled at their public address: that this device's connection to one is up is the fact, so
 * they are a public endpoint reached over that connection's transport, never "NAT unknown".
 * Found live: the workspace server's card said "NAT unknown" beside a working WebSocket to it. Pure.
 */
import type { EdgeTransport, GraphEdge, NatBehaviour, NodeKind } from './model';

export type NodeReach =
  | { kind: 'nat'; nat: NatBehaviour }
  /** `transport`: this device's link to it, the one in use first; null while none is drawn, `not_known` where the agent cannot say. */
  | { kind: 'public_endpoint'; transport: EdgeTransport | 'not_known' | null };

const DIALLED: Readonly<Record<NodeKind, boolean>> = {
  workspace_server: true, turn_relay: true, transformer: true, me: false, peer: false, volunteer: false, unknown: false,
};

/** The transport of this device's link to `nodeId`: the active one, else any that has not failed. */
function linkTransport(meId: string, nodeId: string, edges: Iterable<GraphEdge>): EdgeTransport | 'not_known' | null {
  const links: GraphEdge[] = [...edges].filter((e: GraphEdge): boolean => e.source === meId && e.target === nodeId && e.state !== 'failed');
  const best: GraphEdge | undefined = links.find((e: GraphEdge): boolean => e.state === 'active') ?? links[0];
  return best === undefined ? null : best.transportKnown ? best.transport : 'not_known';
}

export function reachOf(node: { id: string; kind: NodeKind; nat_behaviour: NatBehaviour }, meId: string, edges: Iterable<GraphEdge>): NodeReach {
  return DIALLED[node.kind]
    ? { kind: 'public_endpoint', transport: linkTransport(meId, node.id, edges) }
    : { kind: 'nat', nat: node.nat_behaviour };
}
