/**
 * The ways from this device to a peer, each with the figures it gets end to end.
 *
 * Display only: the agent chooses (PathSelection) and names its routes on the edges they cross
 * (`routes`); this lists those routes in the agent's order (route_id), and
 * says what kind of path each is. A figure a measured hop lacks leaves the path's figure unknown
 * rather than guessed.
 */
import type { CostClass, GraphEdge, GraphNode, PathCategory, TopologyGraph } from './model';

export interface PathMetrics {
  rttMs: number | null;
  jitterMs: number | null;
  /** End to end, from independent per-hop losses. */
  lossPct: number | null;
  /** The narrowest hop. */
  throughputKbps: number | null;
  /** The sum of the hops' ranks: the agent's rank is additive along a path. */
  rank: number | null;
  /** The dearest hop. */
  cost: CostClass;
}

export interface PathOption {
  /** The edge ids joined by `>`: unique per path. */
  key: string;
  edges: readonly GraphEdge[];
  /** Me, the relays in order, the peer. */
  nodeIds: readonly string[];
  via: readonly GraphNode[];
  category: PathCategory;
  metrics: PathMetrics;
}

/** `floor`: a hop is carrying traffic below its class's quality floor (the agent's `degraded`). */
export type PathStatus = 'ok' | 'candidate' | 'failed' | 'floor';

const COST_ORDER: readonly CostClass[] = ['free', 'operated', 'third_party_metered', 'server_metered'];

const sum = (xs: readonly (number | null)[]): number | null => (xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0));

/** A hop the agent states a cost for and no reading. */
const saysNothing = ({ metrics: m }: GraphEdge): boolean => m.source === 'derived' && [m.rttMs, m.jitterMs, m.lossPct, m.throughputKbps].every((v) => v === null);

/**
 * The hops whose figures make the path's. The agent measures a route end to end and states it on
 * its first hop, the later ones stating nothing: that hop alone is then the whole route's, unless
 * it is shared, when the figures may be another route's and none are taken.
 */
function measuredHops(edges: readonly GraphEdge[]): readonly GraphEdge[] {
  const [first, ...later]: readonly GraphEdge[] = edges;
  const wholeOnFirst: boolean = later.length > 0 && later.every(saysNothing);
  return !wholeOnFirst ? edges : first.routes.length > 1 ? later : [first];
}

export function aggregate(edges: readonly GraphEdge[]): PathMetrics {
  const m: GraphEdge['metrics'][] = measuredHops(edges).map((e: GraphEdge) => e.metrics);
  const losses: (number | null)[] = m.map((x) => x.lossPct);
  const kbps: (number | null)[] = m.map((x) => x.throughputKbps);
  return {
    rttMs: sum(m.map((x) => x.rttMs)),
    jitterMs: sum(m.map((x) => x.jitterMs)),
    lossPct: losses.some((x) => x === null) ? null : 100 * (1 - (losses as number[]).reduce((a, b) => a * (1 - b / 100), 1)),
    throughputKbps: kbps.some((x) => x === null) ? null : Math.min(...(kbps as number[])),
    rank: sum(m.map((x) => x.rank)),
    cost: COST_ORDER[Math.max(...edges.map((e: GraphEdge): number => COST_ORDER.indexOf(e.cost)))],
  };
}

/** What kind of path crossing these relays is, in the agent's names for them. */
export function categoryOf(via: readonly GraphNode[], edges: readonly GraphEdge[]): PathCategory {
  const has = (kind: GraphNode['kind']): boolean => via.some((n: GraphNode): boolean => n.kind === kind);
  if (has('workspace_server') || edges.some((e: GraphEdge): boolean => e.pathKind === 'server_relay')) return 'server_relay';
  // The agent draws every relay as a TURN relay and says who runs it; ours are ours either way.
  if (has('transformer') || via.some((n: GraphNode): boolean => n.kind === 'turn_relay' && n.operator === 'avarok')) return 'owned_relay';
  if (has('turn_relay')) return 'cloudflare_turn';
  if (has('volunteer') || edges.some((e: GraphEdge): boolean => e.pathKind === 'peer_relay')) return 'volunteer';
  return 'direct';
}

function option(graph: TopologyGraph, edges: readonly GraphEdge[], nodeIds: readonly string[]): PathOption | null {
  const via: GraphNode[] = [];
  for (const id of nodeIds.slice(1, -1)) {
    const n: GraphNode | undefined = graph.nodes.get(id);
    if (n === undefined) return null;
    via.push(n);
  }
  return { key: edges.map((e: GraphEdge): string => e.id).join('>'), edges, nodeIds, via, category: categoryOf(via, edges), metrics: aggregate(edges) };
}

/**
 * The edges between two nodes, outbound first, a working one before a failed one, then by rank. A
 * C2S edge not carrying the session (a measured WebTransport standby to a relay) comes last: it
 * carries no peer's traffic, so a peer's path over that relay is its relay edge, never it.
 */
function between(graph: TopologyGraph, a: string, b: string): GraphEdge[] {
  const idleC2s = (e: GraphEdge): boolean => e.pathKind === 'c2s' && e.state !== 'active' && e.state !== 'degraded';
  const score = (e: GraphEdge): number => (idleC2s(e) ? 4 : 0) + (e.source === a ? 0 : 2) + (e.state === 'failed' ? 1 : 0);
  return [...graph.edges.values()]
    .filter((e: GraphEdge): boolean => (e.source === a && e.target === b) || (e.source === b && e.target === a))
    .sort((x, y) => score(x) - score(y) || (x.metrics.rank ?? Infinity) - (y.metrics.rank ?? Infinity));
}

/** The path along these nodes over the best edge of each pair; null when a pair has none. */
export function pathAlong(graph: TopologyGraph, nodeIds: readonly string[]): PathOption | null {
  if (nodeIds.length < 2) return null;
  const edges: GraphEdge[] = [];
  for (let i: number = 1; i < nodeIds.length; i += 1) {
    const best: GraphEdge | undefined = between(graph, nodeIds[i - 1], nodeIds[i])[0];
    if (best === undefined) return null;
    edges.push(best);
  }
  return option(graph, edges, nodeIds);
}

/**
 * The agent's routes to this peer in the agent's own order (route_id), each complete from hop 1 to
 * its last; a route with a gap is left out. Not re-ranked here: the order a class prefers is the
 * agent's policy, which the wire does not carry yet, and the UI does not guess it.
 */
export function routesTo(graph: TopologyGraph, peerCid: bigint): PathOption[] {
  const byRoute: Map<number, { hops: number; edges: Map<number, GraphEdge> }> = new Map();
  for (const e of graph.edges.values()) {
    for (const r of e.routes) {
      if (r.peer_cid !== peerCid) continue;
      const route: { hops: number; edges: Map<number, GraphEdge> } = byRoute.get(r.route_id) ?? { hops: r.hops, edges: new Map<number, GraphEdge>() };
      route.edges.set(r.hop, e);
      byRoute.set(r.route_id, route);
    }
  }
  const out: PathOption[] = [];
  for (const [, { hops, edges }] of [...byRoute.entries()].sort(([a], [b]) => a - b)) {
    const ordered: GraphEdge[] = [];
    for (let h: number = 1; h <= hops; h += 1) { const e: GraphEdge | undefined = edges.get(h); if (e !== undefined) ordered.push(e); }
    if (ordered.length !== hops) continue;
    const nodeIds: string[] = [graph.meId];
    let whole: boolean = true;
    for (const e of ordered) {
      const last: string = nodeIds[nodeIds.length - 1];
      if (e.source === last) nodeIds.push(e.target);
      else if (e.target === last) nodeIds.push(e.source);
      else { whole = false; break; }
    }
    const p: PathOption | null = whole ? option(graph, ordered, nodeIds) : null;
    if (p !== null) out.push(p);
  }
  return out;
}

/** `path`, which its peer's traffic takes now, with the figures the agent states of that route whole. */
export function inUseFigures(graph: TopologyGraph, path: PathOption): PathOption {
  const measured: GraphNode['measured'] = graph.nodes.get(path.nodeIds[path.nodeIds.length - 1])?.measured ?? null;
  if (measured === null) return path;
  const { source: _source, ...figures } = measured;
  return { ...path, metrics: { ...figures, cost: path.metrics.cost } };
}

export function statusOf(path: PathOption): PathStatus {
  const has = (state: GraphEdge['state']): boolean => path.edges.some((e: GraphEdge): boolean => e.state === state);
  return has('failed') ? 'failed' : has('candidate') ? 'candidate' : 'ok';
}

export const sameNodes = (p: PathOption, nodeIds: readonly string[]): boolean =>
  p.nodeIds.length === nodeIds.length && p.nodeIds.every((id: string, i: number): boolean => id === nodeIds[i]);
