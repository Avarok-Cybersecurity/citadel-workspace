/**
 * This device's connection to the workspace server, and the ways it could take: the transport the
 * session is on now, and each WebTransport path the agent has measured through one of our relays.
 *
 * Display only. The agent connects over WebSocket first, then measures WebTransport in the
 * background; until the session can move between them (reattach v3) a measured path is a standby.
 * The connection in use is the C2S route whose every hop is active.
 */
import type { EdgeTransport, GraphEdge, GraphNode, TopologyGraph, WebTransportState } from './model';
import { aggregate, type PathMetrics } from './paths';

export type ServerPathStatus = 'use' | 'standby' | 'probing' | 'failed' | 'not_in_browser';

export interface ServerPathView {
  /** The edge ids joined by `>`. */
  key: string;
  /** The transport this device speaks on the first hop: what "connected over" names. */
  transport: EdgeTransport;
  /** The relays between this device and the server, in order; empty for the direct connection. */
  via: readonly GraphNode[];
  status: ServerPathStatus;
  metrics: PathMetrics;
  /** Why the last attempt failed, by the agent's name for it. */
  failure: string | null;
}

export interface ServerConnectionView {
  server: GraphNode;
  /** The transport of the connection in use; null while none is up. */
  activeTransport: EdgeTransport | null;
  paths: readonly ServerPathView[];
}

const STATUS_OF_STATE: Readonly<Record<GraphEdge['state'], ServerPathStatus>> = {
  active: 'use', degraded: 'use', standby: 'standby', candidate: 'probing', failed: 'failed',
};
const STATUS_OF_WT: Readonly<Record<WebTransportState, ServerPathStatus>> = {
  active: 'use', standby: 'standby', probing: 'probing', unreachable: 'failed',
};
const ORDER: Readonly<Record<ServerPathStatus, number>> = { use: 0, standby: 1, probing: 2, failed: 3, not_in_browser: 4 };

const c2s = (e: GraphEdge): boolean => e.pathKind === 'c2s';
const joins = (e: GraphEdge, a: string, b: string): boolean => (e.source === a && e.target === b) || (e.source === b && e.target === a);

/** The worse of the hops' statuses: a path is only as up as its weakest hop. */
const worst = (hops: readonly ServerPathStatus[]): ServerPathStatus => hops.reduce((a, b) => (ORDER[b] > ORDER[a] ? b : a), 'use');

function path(edges: readonly GraphEdge[], via: readonly GraphNode[], refusedHere: boolean): ServerPathView {
  // A relay's WebTransport edge reports its own state on the relay; it speaks for the whole path.
  const relayed: ServerPathStatus | null = via[0]?.webTransport == null ? null : STATUS_OF_WT[via[0].webTransport.state];
  const measured: ServerPathStatus = relayed ?? worst(edges.map((e) => STATUS_OF_STATE[e.state]));
  // A WebTransport path this browser can never use is not a failure (browser-webtransport.ts).
  const overWt: boolean = relayed !== null || edges[0].transport === 'web_transport';
  const status: ServerPathStatus = refusedHere && overWt && measured !== 'use' ? 'not_in_browser' : measured;
  return {
    key: edges.map((e) => e.id).join('>'), transport: edges[0].transport, via, status,
    metrics: aggregate(edges), failure: edges.find((e) => e.failure !== null)?.failure ?? null,
  };
}

/** The connection to the first workspace server the graph shows; null when it shows none. */
export function serverConnection(graph: TopologyGraph, refusedHere: boolean): ServerConnectionView | null {
  const server: GraphNode | undefined = [...graph.nodes.values()].find((n) => n.kind === 'workspace_server');
  if (server === undefined) return null;
  const edges: GraphEdge[] = [...graph.edges.values()].filter(c2s);
  const paths: ServerPathView[] = edges.filter((e) => joins(e, graph.meId, server.id)).map((e) => path([e], [], refusedHere));
  for (const relay of graph.nodes.values()) {
    if (relay.id === graph.meId || relay.id === server.id) continue;
    const first: GraphEdge | undefined = edges.find((e) => joins(e, graph.meId, relay.id));
    const second: GraphEdge | undefined = edges.find((e) => joins(e, relay.id, server.id));
    if (first !== undefined && second !== undefined) paths.push(path([first, second], [relay], refusedHere));
  }
  paths.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  return { server, activeTransport: paths.find((p) => p.status === 'use')?.transport ?? null, paths };
}
