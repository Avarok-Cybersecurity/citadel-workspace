/**
 * Up and down rates, from the byte counters the agent puts on a session's own links.
 *
 * A rate is the difference between two snapshots of one agent run, over the time between them. A
 * link with no counter, seen once, or whose counter went back is unknown, never zero. The session's
 * whole traffic is its connection to the workspace plus each peer path that does not ride it (what
 * the server relays to a peer is already inside that connection). Pure.
 */
import type { EdgeBytes, GraphEdge, GraphNode, TopologyGraph } from './model';

/** Kbit/s, as this device sends (`up`) and receives (`down`). */
export interface Rate { up: number; down: number }

export type Traffic =
  /** This agent keeps no counters at all. */
  | { kind: 'unreported' }
  /** It does, but none for this. */
  | { kind: 'uncounted' }
  /** A counter seen once: a rate needs two. */
  | { kind: 'measuring' }
  /** The agent stopped answering: what passes now cannot be told. */
  | { kind: 'silent' }
  | { kind: 'rate'; rate: Rate };

export interface TrafficSample {
  agentInstance: bigint;
  /** Unix ms, by the agent's clock. */
  at: number;
  bytes: ReadonlyMap<string, EdgeBytes>;
}

/** The counters seen, oldest first; null once the agent stopped answering. */
export type TrafficSamples = readonly TrafficSample[] | null;

/** Long enough to steady a figure asked for every two seconds, short enough to follow it. */
export const RATE_WINDOW_MS: number = 6_000;

function sampleOf(graph: TopologyGraph): TrafficSample {
  const bytes: Map<string, EdgeBytes> = new Map();
  for (const e of graph.edges.values()) if (e.bytes !== null) bytes.set(e.id, e.bytes);
  return { agentInstance: graph.agentInstance, at: graph.timestamp, bytes };
}

/** `samples` (oldest first) with the graph's counters added, and what the window has passed let go. */
export function withSample(samples: readonly TrafficSample[], graph: TopologyGraph): readonly TrafficSample[] {
  const next: TrafficSample = sampleOf(graph);
  if (samples[samples.length - 1]?.at === next.at) return samples;
  return [...samples.filter((s: TrafficSample): boolean => s.agentInstance === next.agentInstance && s.at < next.at && next.at - s.at <= RATE_WINDOW_MS), next];
}

function edgeRate(samples: readonly TrafficSample[], edgeId: string): Rate | null {
  const last: TrafficSample | undefined = samples[samples.length - 1];
  const now: EdgeBytes | undefined = last?.bytes.get(edgeId);
  const first: TrafficSample | undefined = samples.find((s: TrafficSample): boolean => s.bytes.has(edgeId));
  const then: EdgeBytes | undefined = first?.bytes.get(edgeId);
  if (last === undefined || now === undefined || first === undefined || then === undefined || first === last) return null;
  if (now.tx < then.tx || now.rx < then.rx) return null;
  // Bytes × 8 over ms is kbit/s.
  const kbps = (bytes: bigint): number => (Number(bytes) * 8) / (last.at - first.at);
  return { up: kbps(now.tx - then.tx), down: kbps(now.rx - then.rx) };
}

const reports = (graph: TopologyGraph): boolean => [...graph.edges.values()].some((e: GraphEdge): boolean => e.bytes !== null);

function sum(graph: TopologyGraph, samples: TrafficSamples, edges: readonly GraphEdge[]): Traffic {
  if (!reports(graph)) return { kind: 'unreported' };
  const counted: GraphEdge[] = edges.filter((e: GraphEdge): boolean => e.bytes !== null);
  if (counted.length === 0) return { kind: 'uncounted' };
  if (samples === null) return { kind: 'silent' };
  const total: Rate = { up: 0, down: 0 };
  for (const e of counted) {
    const rate: Rate | null = edgeRate(samples, e.id);
    if (rate === null) return { kind: 'measuring' };
    total.up += rate.up;
    total.down += rate.down;
  }
  return { kind: 'rate', rate: total };
}

/** What one link carries now. */
export const edgeTraffic = (graph: TopologyGraph, samples: TrafficSamples, edge: GraphEdge): Traffic => sum(graph, samples, [edge]);

/** What the whole session carries now. */
export function sessionTraffic(graph: TopologyGraph, samples: TrafficSamples): Traffic {
  return sum(graph, samples, [...graph.edges.values()].filter((e: GraphEdge): boolean => e.pathKind !== 'server_relay'));
}

/** The session's rate at one snapshot. */
export interface RateAt extends Rate { at: number }

/** What the live graph shows. */
export const HISTORY_MS: number = 60_000;

/** `history` (oldest first) with the session's rate at `graph` added, where it is known, and what a minute has passed let go. */
export function withRate(history: readonly RateAt[], graph: TopologyGraph, samples: readonly TrafficSample[]): readonly RateAt[] {
  const now: Traffic = sessionTraffic(graph, samples);
  if (now.kind !== 'rate' || history[history.length - 1]?.at === graph.timestamp) return history;
  return [...history.filter((r: RateAt): boolean => r.at < graph.timestamp && graph.timestamp - r.at <= HISTORY_MS), { at: graph.timestamp, ...now.rate }];
}

/** What passes between this device and `node`: a peer's own counters, or a relay's or the server's links. */
export function nodeTraffic(graph: TopologyGraph, samples: TrafficSamples, node: GraphNode): Traffic {
  if (node.id === graph.meId) return sessionTraffic(graph, samples);
  const edges: GraphEdge[] = [...graph.edges.values()];
  // The server's figure is this session's connection to it, by whichever way it goes now: that holds what it relays to peers.
  if (node.kind === 'workspace_server') return sum(graph, samples, edges.filter((e: GraphEdge): boolean => e.pathKind === 'c2s'));
  return sum(graph, samples, edges.filter((e: GraphEdge): boolean => e.source === node.id || e.target === node.id));
}
