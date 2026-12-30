/**
 * What this session connects to and through, read from its graph for Settings → Network: the server
 * and the people at the far ends, what each relay carries for this session, and how many of the map's
 * lines are in use. Pure.
 */
import type { GraphEdge, GraphNode, PathCategory, PathChoice, PathChoices, TopologyGraph, TrafficClass, UsageClass } from './model';
import type { PathOption } from './paths';
import { choiceOf, pathOfChoice } from './selection';
import { serverConnection, type ServerConnectionView } from './server-paths';

/** A connection's far end, with the figures of the path it uses now. */
export interface ConnectionView {
  node: GraphNode;
  /** How each class of traffic reaches a peer now; empty for the server and for a peer with no path yet. */
  categories: ReadonlyMap<TrafficClass, PathCategory>;
  rttMs: number | null;
  lossPct: number | null;
}

const byName = (a: GraphNode, b: GraphNode): number => a.label.localeCompare(b.label);
const ofKind = (graph: TopologyGraph, kind: GraphNode['kind']): GraphNode[] => [...graph.nodes.values()].filter((n: GraphNode): boolean => n.kind === kind).sort(byName);

function peerConnection(graph: TopologyGraph, choices: PathChoices, node: GraphNode): ConnectionView {
  const categories: Map<TrafficClass, PathCategory> = new Map();
  for (const cls of ['messaging', 'media'] as const) {
    const choice: PathChoice | null = choiceOf(choices, node.id, cls);
    if (choice !== null) categories.set(cls, choice.category);
  }
  // Messages always have a path; a call's exists only while there is one to carry.
  const used: PathChoice | null = choiceOf(choices, node.id, 'messaging') ?? choiceOf(choices, node.id, 'media');
  const path: PathOption | null = used === null ? null : pathOfChoice(graph, [], used);
  return { node, categories, rttMs: path?.metrics.rttMs ?? null, lossPct: path?.metrics.lossPct ?? null };
}

/** The workspace server first, then each peer by name. */
export function connections(graph: TopologyGraph, choices: PathChoices): ConnectionView[] {
  // Only the path in use is read, and that one is in use whatever this browser refuses.
  const server: ServerConnectionView | null = serverConnection(graph, false);
  const active: ServerConnectionView['paths'][number] | undefined = server?.paths.find((p): boolean => p.status === 'use');
  const first: ConnectionView[] = server === null ? [] : [{ node: server.server, categories: new Map(), rttMs: active?.metrics.rttMs ?? null, lossPct: active?.metrics.lossPct ?? null }];
  return [...first, ...ofKind(graph, 'peer').map((n: GraphNode): ConnectionView => peerConnection(graph, choices, n))];
}

const carries = (e: GraphEdge): boolean => e.inUseBy.length > 0 && (e.state === 'active' || e.state === 'degraded');

/** How many of the map's lines are in use now. Two ways between the same two cards are one line on it. */
export function linksInUse(graph: TopologyGraph): { inUse: number; total: number } {
  const lines: Map<string, boolean> = new Map();
  for (const e of graph.edges.values()) {
    const ends: string = [e.source, e.target].sort().join('|');
    lines.set(ends, lines.get(ends) === true || carries(e));
  }
  return { inUse: [...lines.values()].filter(Boolean).length, total: lines.size };
}

/** One of this session's connections that crosses a relay, a volunteer or the server. */
export interface CarriedConnection {
  far: GraphNode;
  /** What crosses it now; empty while it only stands by. */
  uses: readonly UsageClass[];
}

/** This session's connections through `hop`: each link from it to a far end, those in use first. */
export function carriedBy(graph: TopologyGraph, hop: GraphNode): CarriedConnection[] {
  const found: Map<string, CarriedConnection> = new Map();
  for (const e of graph.edges.values()) {
    const farId: string | null = e.source === hop.id ? e.target : e.target === hop.id ? e.source : null;
    const far: GraphNode | undefined = farId === null || farId === graph.meId || e.state === 'failed' ? undefined : graph.nodes.get(farId);
    if (far === undefined || (far.kind !== 'peer' && far.kind !== 'workspace_server')) continue;
    const uses: readonly UsageClass[] = carries(e) ? e.inUseBy : [];
    found.set(far.id, { far, uses: [...new Set([...(found.get(far.id)?.uses ?? []), ...uses])] });
  }
  return [...found.values()].sort((a: CarriedConnection, b: CarriedConnection): number => Number(b.uses.length > 0) - Number(a.uses.length > 0) || byName(a.far, b.far));
}

/** This device's best measured link to `node`; null when none is up or measured. */
export function linkTo(graph: TopologyGraph, node: GraphNode): GraphEdge | null {
  const links: GraphEdge[] = [...graph.edges.values()].filter((e: GraphEdge): boolean =>
    e.state !== 'failed' && ((e.source === graph.meId && e.target === node.id) || (e.target === graph.meId && e.source === node.id)));
  const order = (e: GraphEdge): number => e.metrics.rttMs ?? Number.POSITIVE_INFINITY;
  return links.sort((a: GraphEdge, b: GraphEdge): number => Number(order(a) > order(b)) - Number(order(a) < order(b)))[0] ?? null;
}
