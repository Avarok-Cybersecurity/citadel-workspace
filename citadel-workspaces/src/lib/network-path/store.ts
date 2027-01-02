/**
 * The latest network graph and path selections of each session, keyed by session CID.
 *
 * A snapshot replaces the last one, never merges into it, and one no newer (`isNewer`) than the
 * last is dropped. Selections are kept as sent and resolved against whichever graph is current,
 * so one that arrives before its first snapshot is not lost. A snapshot the adapter refuses is
 * reported and the last good graph stays on screen.
 *
 * Pure state plus listeners; wiring.ts feeds it from the agent socket.
 */
import { toChoice, toGraph, trafficClassOf } from './graph';
import { coordinateKey, type PathChoice, type PathChoices, type TopologyGraph, type TrafficClass } from './model';
import type { WireSelection, WireTopology } from './wire';

export interface SessionNetwork {
  graph: TopologyGraph | null;
  choices: PathChoices;
}

interface SessionState {
  graph: TopologyGraph | null;
  /** Peer coordinate, then class: the latest selection as sent. */
  selections: Map<string, Map<TrafficClass, WireSelection>>;
  snapshot: SessionNetwork;
}

const EMPTY: SessionNetwork = Object.freeze({ graph: null, choices: new Map() });

function resolve(state: SessionState): SessionNetwork {
  const choices: Map<string, Map<TrafficClass, PathChoice>> = new Map();
  if (state.graph !== null) {
    for (const byClass of state.selections.values()) {
      for (const selection of byClass.values()) {
        const { peerId, cls, choice } = toChoice(selection);
        const peer: Map<TrafficClass, PathChoice> = choices.get(peerId) ?? new Map();
        peer.set(cls, choice);
        choices.set(peerId, peer);
      }
    }
  }
  return { graph: state.graph, choices };
}

/**
 * Whether `topology` is newer than `held`. `seq` counts within one agent run: a restarted agent
 * starts again at 1 under a new `agent_instance`, and its maps are newer than any of the last run's.
 */
export function isNewer(topology: WireTopology, held: TopologyGraph): boolean {
  return topology.agent_instance !== held.agentInstance || topology.seq > held.seq;
}

export type RefusalReporter = (cid: bigint, error: unknown) => void;

export class NetworkPathStore {
  private readonly sessions: Map<bigint, SessionState> = new Map();
  private readonly listeners: Set<() => void> = new Set();

  constructor(private readonly reportRefusal: RefusalReporter) {}

  private state(cid: bigint): SessionState {
    let s: SessionState | undefined = this.sessions.get(cid);
    if (s === undefined) {
      s = { graph: null, selections: new Map(), snapshot: EMPTY };
      this.sessions.set(cid, s);
    }
    return s;
  }

  private changed(s: SessionState): void {
    s.snapshot = resolve(s);
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Adopts a snapshot newer than the last. One no newer is dropped on purpose (the graph on screen
   * is newer); one the adapter refuses goes to reportRefusal, and the last good graph stays.
   */
  ingestTopology(cid: bigint, topology: WireTopology): void {
    const s: SessionState = this.state(cid);
    if (s.graph !== null && !isNewer(topology, s.graph)) return;
    let graph: TopologyGraph;
    try {
      graph = toGraph(topology);
    } catch (error: unknown) {
      this.reportRefusal(cid, error);
      return;
    }
    s.graph = graph;
    this.changed(s);
  }

  ingestSelection(cid: bigint, selection: WireSelection): void {
    const s: SessionState = this.state(cid);
    const peerKey: string = coordinateKey(selection.peer);
    const byClass: Map<TrafficClass, WireSelection> = s.selections.get(peerKey) ?? new Map();
    byClass.set(trafficClassOf(selection.traffic_class), selection);
    s.selections.set(peerKey, byClass);
    this.changed(s);
  }

  /** GetNetworkTopology's answer: its snapshot as any other, and its selections as the whole current set. */
  ingestAnswer(cid: bigint, topology: WireTopology, selections: readonly WireSelection[]): void {
    this.ingestTopology(cid, topology);
    this.ingestSelections(cid, selections);
  }

  /** Every current selection of the session, in place of what was held. */
  ingestSelections(cid: bigint, selections: readonly WireSelection[]): void {
    const s: SessionState = this.state(cid);
    s.selections = new Map();
    for (const selection of selections) {
      const peerKey: string = coordinateKey(selection.peer);
      s.selections.set(peerKey, (s.selections.get(peerKey) ?? new Map()).set(trafficClassOf(selection.traffic_class), selection));
    }
    this.changed(s);
  }

  /** Forgets a session: signed out, or its agent went away. */
  forget(cid: bigint): void {
    if (!this.sessions.delete(cid)) return;
    for (const listener of [...this.listeners]) listener();
  }

  get(cid: bigint | null): SessionNetwork {
    if (cid === null) return EMPTY;
    return this.sessions.get(cid)?.snapshot ?? EMPTY;
  }

  /** The latest selection for one peer and class, whether or not a graph names the peer's node. */
  selection(cid: bigint | null, peerCid: bigint, cls: TrafficClass): WireSelection | null {
    const held: SessionState | undefined = cid === null ? undefined : this.sessions.get(cid);
    for (const byClass of held?.selections.values() ?? []) {
      const selection: WireSelection | undefined = byClass.get(cls);
      if (selection?.peer_cid === peerCid) return selection;
    }
    return null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }
}
