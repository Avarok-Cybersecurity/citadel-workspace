/**
 * The network graph as the UI draws and reasons about it: nodes keyed by coordinate, edges keyed
 * by `from|to|transport`. graph.ts builds it from the agent's topology; everything else (paths,
 * the panel, the dialog, Settings → Network) reads only this. The value types are the agent's own,
 * generated: a new kind or transport is a compile error in the copy tables, never a silent blank.
 */
import type {
  ByteCount, CostClass, EdgePathKind, EdgeState, EdgeTransport, FloorBreachReport, FloorReport, LinkWeight, NatBehaviour, NetworkTopologicalNode, NodeKind, NodeOperator,
  NodePlatform, NodePresence, PathCategory, PathSelection, PathWarning, RouteHop, SelectionReason, UsageClass, WeightSource,
} from 'citadel-internal-service-wasm-client';
import type { WebTransportCapability } from './web-transport';
import type { NodeReach } from './reach';

export type { WebTransportCapability, WebTransportState } from './web-transport';
export type {
  FloorBreachReport, FloorReport, CostClass, EdgePathKind, EdgeState, EdgeTransport, NatBehaviour, NodeKind, NodeOperator, NodePlatform, NodePresence,
  PathCategory, PathWarning, RouteHop, SelectionReason, UsageClass, WeightSource,
};

/** The dialog's two tabs: the agent's reliable + ordered, and unreliable + unordered, classes. */
export type TrafficClass = 'messaging' | 'media';

export const TRAFFIC_CLASSES: readonly TrafficClass[] = ['messaging', 'media'];

/** An edge's figures; a figure the agent has not measured is null, never zero. */
export interface EdgeMetrics {
  rttMs: number | null;
  jitterMs: number | null;
  lossPct: number | null;
  throughputKbps: number | null;
  /** The agent's scorer: lower is better, additive along a path; null when unusable or unknown. */
  rank: number | null;
  source: WeightSource;
}

export type GraphNode = Pick<NetworkTopologicalNode<LinkWeight>, 'x' | 'y' | 'z' | 'kind' | 'label' | 'cid' | 'nat_behaviour' | 'presence'> & {
  /** The coordinate, `x,y,z`: unique and stable across snapshots. */
  id: string;
  platform: NodePlatform | null;
  region: string | null;
  /** A relay's country (ISO 3166-1 alpha-2) as its operator declared it; null when none was. */
  country: string | null;
  /** A relay's address as its entry gives it (its TURN URL's host, a name or an IP); null for any other node. */
  address: string | null;
  /** The IPs the agent resolved `address` to, IPv4 first; null while pending, after a failure, and for any other node. */
  ips: readonly string[] | null;
  operator: NodeOperator | null;
  /** A relay's WebTransport edge and its state; null for every other node and a relay without one. */
  webTransport: WebTransportCapability | null;
  /** A peer's current route's figures past each class's floor, as the agent judged them; empty otherwise. */
  breaches: ReadonlyMap<TrafficClass, FloorBreachReport>;
  /** A peer's current route's figures end to end; null until the agent has read them, or says them. */
  measured: EdgeMetrics | null;
  /** How it is reached (reach.ts): what its tag says, read by every view of the node. */
  reach: NodeReach;
};

/** Bytes this device sent (`tx`) and received (`rx`) over a link since its counter began. */
export type EdgeBytes = ByteCount;

export interface GraphEdge {
  /** `source|target|transport`. */
  id: string;
  source: string;
  target: string;
  transport: EdgeTransport;
  /** False where the agent cannot tell how the link is carried: `transport` is then not to be shown. */
  transportKnown: boolean;
  pathKind: EdgePathKind;
  state: EdgeState;
  inUseBy: readonly UsageClass[];
  routes: readonly RouteHop[];
  encrypted: boolean;
  cost: CostClass;
  failure: string | null;
  metrics: EdgeMetrics;
  /** The link's own counter; null where the agent keeps none, never zero. */
  bytes: EdgeBytes | null;
}

export interface TopologyGraph {
  nodes: ReadonlyMap<string, GraphNode>;
  edges: ReadonlyMap<string, GraphEdge>;
  meId: string;
  /** The agent run that wrote the snapshot; `seq` orders snapshots of one run only. */
  agentInstance: bigint;
  seq: bigint;
  /** Unix ms. */
  timestamp: number;
  /** Peers the agent left out to bound the snapshot. */
  omittedPeers: number;
  /** The policy this session's selection follows; null until the agent states one. */
  policy: ReadonlyMap<TrafficClass, ClassPolicy> | null;
}

/** One class's policy as the agent reports it: every path kind best first, and the floor. */
export interface ClassPolicy {
  order: readonly PathCategory[];
  floor: FloorReport;
}

/** What the agent says a peer's class uses now: its nodes from me to the peer, both included. */
export type PathChoice = Pick<PathSelection, 'category' | 'pinned' | 'reason'> & {
  nodeIds: readonly string[];
  warning: PathWarning | null;
  /** The path the person chose; null under Auto, and from an agent before 0.15.43. */
  pinnedPath: PathCategory | null;
  /** The chosen path stopped working and the agent chooses until it is back; null where it does not say. */
  overridden: boolean | null;
};

/** A session's choices: peer node id, then class. */
export type PathChoices = ReadonlyMap<string, ReadonlyMap<TrafficClass, PathChoice>>;

export const coordinateKey = (p: { x: number; y: number; z: number }): string => `${p.x},${p.y},${p.z}`;
