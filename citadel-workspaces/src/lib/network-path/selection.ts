/**
 * What the path panel shows for one peer and one traffic class: Auto or Manual, the path in use,
 * the agent's warning about it, and each of the agent's routes with its figures and the one action
 * it offers.
 *
 * "If it works, it stays": the agent moves an Auto path only when it fails or drops below its
 * floor, and never overrides a pin; a failing pin is warned about (by the agent), with a way back
 * to Auto. This module only describes what the agent reported; the requests are the caller's
 * (PathCommand), and a pin names a kind of path (PinPath's `path`), as the agent takes it.
 */
import type { EdgeTransport, GraphNode, PathCategory, PathChoice, PathChoices, PathWarning, TopologyGraph, TrafficClass } from './model';
import { pathAlong, routesTo, sameNodes, statusOf, type PathMetrics, type PathOption, type PathStatus } from './paths';

/** "Use this path" on another kind of path; "Pin this path" on the one in use while Auto. */
export type RowAction = 'use' | 'pin' | null;

export interface PathRowView {
  /** 1-based place in the agent's order. */
  place: number;
  key: string;
  category: PathCategory;
  status: PathStatus;
  inUse: boolean;
  pinned: boolean;
  /** Failed or not yet up: there are no figures to show. */
  down: boolean;
  metrics: PathMetrics;
  hops: readonly GraphNode[];
  transports: readonly EdgeTransport[];
  action: RowAction;
}

export interface PanelView {
  mode: 'auto' | 'manual';
  inUse: PathOption | null;
  inUseStatus: PathStatus | null;
  /** The agent's kind for the path in use, which a pin names. */
  inUseCategory: PathCategory | null;
  warning: PathWarning | null;
  rows: readonly PathRowView[];
}

export type PathCommand =
  | { kind: 'pin'; peerCid: bigint; cls: TrafficClass; category: PathCategory }
  | { kind: 'unpin'; peerCid: bigint; cls: TrafficClass };

/** The graph node of the peer with this CID; null when the graph does not show them. */
export function peerNodeId(graph: TopologyGraph, peerCid: bigint): string | null {
  for (const n of graph.nodes.values()) if ((n.kind === 'peer' || n.kind === 'volunteer') && n.cid === peerCid) return n.id;
  return null;
}

/** The peers a person can pick in the panel, top to bottom as drawn. */
export function selectablePeers(graph: TopologyGraph): GraphNode[] {
  return [...graph.nodes.values()].filter((n: GraphNode): boolean => n.kind === 'peer' && n.cid !== null).sort((a: GraphNode, b: GraphNode): number => a.y - b.y);
}

export function choiceOf(choices: PathChoices, peerId: string, cls: TrafficClass): PathChoice | null {
  return choices.get(peerId)?.get(cls) ?? null;
}

/** The path a choice names: one of the listed routes when it walks the same nodes, else along its nodes. */
export function pathOfChoice(graph: TopologyGraph, paths: readonly PathOption[], choice: PathChoice): PathOption | null {
  return paths.find((p: PathOption): boolean => sameNodes(p, choice.nodeIds)) ?? pathAlong(graph, choice.nodeIds);
}

export function panelView(graph: TopologyGraph, choices: PathChoices, peerId: string, cls: TrafficClass): PanelView {
  const peerCid: bigint | null = graph.nodes.get(peerId)?.cid ?? null;
  const routes: PathOption[] = peerCid === null ? [] : routesTo(graph, peerCid);
  const choice: PathChoice | null = choiceOf(choices, peerId, cls);
  const inUse: PathOption | null = choice === null ? null : pathOfChoice(graph, routes, choice);
  // The agent's routes in its order; a path in use it named no route for comes last.
  const paths: PathOption[] = inUse !== null && !routes.some((p) => p.key === inUse.key) ? [...routes, inUse] : routes;
  const pinned: boolean = choice !== null && choice.pinned;
  const inUseCategory: PathCategory | null = choice === null ? null : choice.category;
  const rows: PathRowView[] = paths.map((p: PathOption, i: number): PathRowView => {
    const status: PathStatus = statusOf(p);
    const isInUse: boolean = inUse !== null && p.key === inUse.key;
    const action: RowAction = isInUse ? (pinned ? null : 'pin') : p.category === inUseCategory ? null : 'use';
    return {
      place: i + 1, key: p.key, category: isInUse && inUseCategory !== null ? inUseCategory : p.category, status,
      inUse: isInUse, pinned: isInUse && pinned, down: status === 'failed' || status === 'candidate', metrics: p.metrics,
      hops: p.nodeIds.map((id: string): GraphNode => graph.nodes.get(id) as GraphNode),
      transports: [...new Set(p.edges.map((e) => e.transport))], action,
    };
  });
  return {
    mode: pinned ? 'manual' : 'auto', inUse, inUseStatus: inUse === null ? null : statusOf(inUse), inUseCategory,
    warning: choice?.warning ?? null, rows,
  };
}

/** The request a row's action, or the Auto/Manual switch, sends. */
export function commandFor(view: PanelView, peerCid: bigint, cls: TrafficClass, ask: { row: PathRowView } | { mode: 'auto' | 'manual' }): PathCommand | null {
  if ('mode' in ask) {
    if (ask.mode === view.mode) return null;
    if (ask.mode === 'auto') return { kind: 'unpin', peerCid, cls };
    return view.inUseCategory === null ? null : { kind: 'pin', peerCid, cls, category: view.inUseCategory };
  }
  if (ask.row.action === null) return null;
  return { kind: 'pin', peerCid, cls, category: ask.row.category };
}
