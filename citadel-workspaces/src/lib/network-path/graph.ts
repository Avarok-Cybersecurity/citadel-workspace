/**
 * The adapter: the agent's topology and path selections, as sent, into the graph the UI reads.
 * The one module that maps the wire's fields; a change to the generated bindings is a change here.
 *
 * Each edge is sent once, in its source's outbound list (owner decision 6); an edge also listed
 * inbound is the same edge and is kept once. An edge whose end is not in the snapshot, or a kind
 * this UI has no words for, refuses the whole snapshot (thrown), so nothing is drawn half right.
 */
import type { LinkWeight, NodeKind, TrafficClassReport } from 'citadel-internal-service-wasm-client';
import { coordinateKey, type EdgeMetrics, type GraphEdge, type GraphNode, type PathChoice, type TopologyGraph, type TrafficClass } from './model';
import { reachOf } from './reach';
import { webTransportOf } from './web-transport';
import type { WireEdge, WireNode, WireSelection, WireTopology } from './wire';

const KINDS: Readonly<Record<NodeKind, true>> = {
  me: true, peer: true, workspace_server: true, transformer: true, turn_relay: true, volunteer: true, unknown: true,
};

const CLASS_OF: Readonly<Record<TrafficClassReport, TrafficClass>> = { reliable: 'messaging', unreliable: 'media' };
const WIRE_CLASS_OF: Readonly<Record<TrafficClass, TrafficClassReport>> = { messaging: 'reliable', media: 'unreliable' };

/** The tab a wire class is shown under. */
export function trafficClassOf(wire: TrafficClassReport): TrafficClass {
  return CLASS_OF[wire];
}

/** The wire class a tab stands for, for a pin request. */
export function wireClassOf(cls: TrafficClass): TrafficClassReport {
  return WIRE_CLASS_OF[cls];
}

/** What an agent before `UNNAMED_RELAY` (topology/nodes.rs) called a relay it cannot name; it may be this device's own. */
const NOT_KNOWN_TO_BE_THE_PEERS: string = "The peer's relay";

const metricsOf = (w: LinkWeight): EdgeMetrics => ({
  rttMs: w.rtt_ms ?? null, jitterMs: w.jitter_ms ?? null, lossPct: w.loss_pct ?? null,
  throughputKbps: w.throughput_kbps ?? null, rank: w.rank ?? null, source: w.source,
});

function toNode(n: WireNode): Omit<GraphNode, 'reach'> {
  if (!(n.kind in KINDS)) throw new Error(`a kind this version cannot show: ${String(n.kind)}`);
  // The agent gives a relay's address only; a device's would be its carrier's, shared with others.
  const relay: boolean = n.kind === 'transformer' || n.kind === 'turn_relay';
  return {
    id: coordinateKey(n), x: n.x, y: n.y, z: n.z, kind: n.kind, label: n.label === NOT_KNOWN_TO_BE_THE_PEERS ? 'A relay' : n.label, cid: n.cid ?? null,
    nat_behaviour: n.nat_behaviour, presence: n.presence,
    platform: n.platform ?? null, region: n.region ?? null, operator: n.operator ?? null,
    country: n.country ?? null, address: relay ? n.relay_address ?? null : null, ips: relay ? n.relay_ips ?? null : null, webTransport: webTransportOf(n),
    measured: n.peer_path?.measured == null ? null : metricsOf(n.peer_path.measured),
    breaches: new Map((n.peer_path?.breaches ?? []).map((b) => [CLASS_OF[b.traffic_class], b.breaches])),
  };
}

/** An agent that does not say whether it knows a relayed link's transport called every one TURN-UDP. */
function toEdge(id: string, source: string, target: string, e: WireEdge): GraphEdge {
  const w: WireEdge['weight'] = e.weight;
  const a: WireEdge['edge_attributes'] = e.edge_attributes;
  return {
    id, source, target, transport: a.transport, transportKnown: a.transport_known ?? a.path_kind !== 'turn', pathKind: a.path_kind, state: a.state,
    inUseBy: [...a.in_use_by], routes: [...a.routes], encrypted: a.e2e_encrypted, cost: w.cost.class, failure: a.failure ?? null,
    metrics: metricsOf(w),
    bytes: a.bytes ?? null,
  };
}

export function toGraph(topology: WireTopology): TopologyGraph {
  const found: Map<string, Omit<GraphNode, 'reach'>> = new Map();
  const edges: Map<string, GraphEdge> = new Map();
  const all: WireNode[] = [topology.my_node, ...topology.nodes];
  for (const n of all) {
    const id: string = coordinateKey(n);
    if (!found.has(id)) found.set(id, toNode(n));
  }
  for (const n of all) {
    for (const e of [...n.outbound_edges, ...n.inbound_edges]) {
      const source: string = coordinateKey(e.from_point);
      const target: string = coordinateKey(e.to_point);
      const id: string = `${source}|${target}|${e.edge_attributes.transport}`;
      if (!found.has(source) || !found.has(target)) throw new Error(`an edge ends outside the snapshot: ${id}`);
      if (!edges.has(id)) edges.set(id, toEdge(id, source, target, e));
    }
  }
  const meId: string = coordinateKey(topology.my_node);
  const nodes: Map<string, GraphNode> = new Map([...found].map(([id, n]): [string, GraphNode] => [id, { ...n, reach: reachOf(n, meId, edges.values()) }]));
  return {
    nodes, edges, meId, agentInstance: topology.agent_instance, seq: topology.seq,
    timestamp: Number(topology.timestamp), omittedPeers: topology.omitted_peers,
    policy: topology.policy == null ? null : new Map(topology.policy.classes.map((c) => [CLASS_OF[c.traffic_class], { order: [...c.order], floor: { ...c.floor } }])),
  };
}

/** A selection as the UI holds it: the peer's node id, its tab, and the path by node ids. */
export function toChoice(selection: WireSelection): { peerId: string; cls: TrafficClass; choice: PathChoice } {
  return {
    peerId: coordinateKey(selection.peer),
    cls: CLASS_OF[selection.traffic_class],
    choice: {
      nodeIds: selection.hops.map(coordinateKey), category: selection.category, pinned: selection.pinned,
      reason: selection.reason, warning: selection.warning ?? null,
      pinnedPath: selection.pinned_path ?? null, overridden: selection.overridden ?? null,
    },
  };
}

/**
 * What a snapshot says that is news: which nodes there are, and each link's state and what uses it.
 * A round trip or a loss figure moving is not: the agent sends a snapshot whenever one does, which on
 * a live call is about every second, and the canvas flashing at each of them read as flicker.
 */
export function graphNews(graph: TopologyGraph): string {
  const nodes: string = [...graph.nodes.keys()].sort().join(';');
  const edges: string = [...graph.edges.values()].map((e: GraphEdge): string => `${e.id}=${e.state}:${[...e.inUseBy].sort().join(',')}`).sort().join(';');
  return `${nodes}#${edges}`;
}
