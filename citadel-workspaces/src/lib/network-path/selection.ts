/**
 * What the path panel shows for one peer and one traffic class: Auto or Manual, the path in use,
 * the agent's warning about it, and each of the agent's routes with its figures and the one action
 * it offers.
 *
 * "If it works, it stays": the agent moves an Auto path only when it fails or drops below its
 * floor. A pin is a preference: it gives up no route that works, and one that stays broken is left
 * until it works again, so the path in use may not be the pinned one. This module only describes what the agent reported; the requests are the caller's
 * (PathCommand), and a pin names a kind of path (PinPath's `path`), as the agent takes it.
 */
import { transportLine } from './copy';
import type { ClassPolicy, FloorBreachReport, FloorReport, GraphNode, PathCategory, PathChoice, PathChoices, PathWarning, TopologyGraph, TrafficClass } from './model';
import { carriedAnotherWay } from './detour';
import { breachLine } from './floor';
import { inUseFigures, pathAlong, routesTo, sameNodes, statusOf, type PathMetrics, type PathOption, type PathStatus } from './paths';

/** "Use this path" on another kind of path; "Pin this path" on the one in use while Auto. */
export type RowAction = 'use' | 'pin' | null;

/** `detour`: it did not open, and another path to the peer works. */
export type RowStatus = PathStatus | 'detour';

export interface PathRowView {
  /** 1-based place: in the class's policy order when the agent states one, else the agent's route order. */
  place: number;
  key: string;
  category: PathCategory;
  status: RowStatus;
  inUse: boolean;
  pinned: boolean;
  /** Failed or not yet up: there are no figures to show. */
  down: boolean;
  /** Why a failed hop failed, in the agent's words; never dropped when it gives one. */
  failure: string | null;
  metrics: PathMetrics;
  /** Which figures the agent judged past the class's floor: the path in use only, the one it reports on. */
  breaches: FloorBreachReport | null;
  /** Those figures in words, "round trip 420 ms"; null when none is past it. */
  breach: string | null;
  hops: readonly GraphNode[];
  /** How its links are carried, as far as the agent knows. */
  transports: string;
  action: RowAction;
}

export interface PanelView {
  mode: 'auto' | 'manual';
  inUse: PathOption | null;
  inUseStatus: PathStatus | null;
  /** Which figure put it below its floor, in words; null when none did. */
  inUseBreach: string | null;
  /** The agent's kind for the path in use, which a pin names. */
  inUseCategory: PathCategory | null;
  warning: PathWarning | null;
  /** The pinned path was left until it works again; null where the agent does not say. */
  overridden: boolean | null;
  /** The pinned path while another is in use; null when it is in use, and under Auto. */
  chosenElsewhere: PathCategory | null;
  /** Rows follow the class's policy order (the agent stated one); otherwise the agent's route order. */
  ranked: boolean;
  /** The class's floor, as the agent states it; null with no policy, never a default. */
  floor: FloorReport | null;
  rows: readonly PathRowView[];
}

const breached = (b: FloorBreachReport | null): boolean => b !== null && (b.rtt || b.loss || b.jitter);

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

/** The path a choice names, with its figures: one of the listed routes when it walks the same nodes, else along its nodes. */
export function pathOfChoice(graph: TopologyGraph, paths: readonly PathOption[], choice: PathChoice): PathOption | null {
  const path: PathOption | null = paths.find((p: PathOption): boolean => sameNodes(p, choice.nodeIds)) ?? pathAlong(graph, choice.nodeIds);
  return path === null ? null : inUseFigures(graph, path);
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
  // An agent that does not name the pinned path never leaves it: it is the one in use.
  const pinnedPath: PathCategory | null = pinned ? choice?.pinnedPath ?? inUseCategory : null;
  const policy: ClassPolicy | null = graph.policy?.get(cls) ?? null;
  const breaches: FloorBreachReport | null = graph.nodes.get(peerId)?.breaches.get(cls) ?? null;
  const categoryOf = (p: PathOption): PathCategory => (inUse !== null && p.key === inUse.key && inUseCategory !== null ? inUseCategory : p.category);
  const place = (p: PathOption): number => { const i: number = policy === null ? 0 : policy.order.indexOf(categoryOf(p)); return i < 0 ? policy?.order.length ?? 0 : i; };
  // Array.prototype.sort is stable: equal places keep the agent's route order.
  const ordered: PathOption[] = [...paths].sort((a: PathOption, b: PathOption): number => place(a) - place(b));
  const statusFor = (p: PathOption, isInUse: boolean): PathStatus => {
    const s: PathStatus = statusOf(p);
    return s === 'ok' && isInUse && breached(breaches) ? 'floor' : s;
  };
  const floor: FloorReport | null = policy?.floor ?? null;
  const inUseBreach: string | null = inUse === null ? null : breachLine(breaches, inUse.metrics, floor);
  const rows: PathRowView[] = ordered.map((p: PathOption, i: number): PathRowView => {
    const isInUse: boolean = inUse !== null && p.key === inUse.key;
    const verdict: PathStatus = statusFor(p, isInUse);
    const status: RowStatus = !isInUse && p.edges.some((e): boolean => carriedAnotherWay(graph, e)) ? 'detour' : verdict;
    const isPinned: boolean = categoryOf(p) === pinnedPath && (isInUse || pinnedPath !== inUseCategory);
    const action: RowAction = isPinned ? null : isInUse ? 'pin' : p.category === inUseCategory ? null : 'use';
    return {
      place: i + 1, key: p.key, category: categoryOf(p), status,
      inUse: isInUse, pinned: isPinned, down: verdict === 'failed' || verdict === 'candidate', metrics: isInUse && inUse !== null ? inUse.metrics : p.metrics,
      failure: p.edges.find((e): boolean => e.state === 'failed' && e.failure !== null)?.failure ?? null,
      breaches: isInUse ? breaches : null, breach: isInUse ? inUseBreach : null,
      hops: p.nodeIds.map((id: string): GraphNode => graph.nodes.get(id) as GraphNode),
      transports: transportLine(p.edges), action,
    };
  });
  return {
    mode: pinned ? 'manual' : 'auto', inUse, inUseStatus: inUse === null ? null : statusFor(inUse, true), inUseBreach, inUseCategory,
    warning: choice?.warning ?? null, overridden: pinned ? choice?.overridden ?? null : null,
    chosenElsewhere: pinnedPath === inUseCategory ? null : pinnedPath, ranked: policy !== null, floor, rows,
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
