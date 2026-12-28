/**
 * The graph as React Flow's nodes and edges: each card placed by the agent's layout, each line
 * given its geometry and how it is drawn now (on the chosen peer's path for this tab, draining
 * after a switch, dimmed beside the path).
 */
import { carriedAnotherWay } from '@/lib/network-path/detour';
import { CLASS_COPY, KIND_COPY, reachCopy } from '@/lib/network-path/copy';
import { CARD, clearSpot, edgeGeometry, placeNodes, type Drawn, type EdgeGeometry, type GraphFrame, type Point, type Size } from '@/lib/network-path/layout';
import type { GraphNode, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import type { NodeAct, NodeActs } from './node-acts';
import type { EdgeCaption, TopologyFlowEdge } from './TopologyEdgeLine';
import type { TopologyFlowNode } from './TopologyNodeCard';

/** The room a caption's words take at 12px, generously, and what hangs over a card's edge: its tags, and a little air. */
const captionSize = (text: string): Size => ({ halfW: 9 + text.length * 3.4, halfH: 12 });
const TAG_HANG: number = 17;
/** The cross on a failed link. */
const MARK: Size = { halfW: 12, halfH: 12 };
const CLEARANCE: number = 4;

export interface FlowInput {
  graph: TopologyGraph;
  cls: TrafficClass;
  chosenId: string | null;
  pathNodes: ReadonlySet<string>;
  pathEdges: ReadonlySet<string>;
  draining: ReadonlySet<string>;
  frame: GraphFrame;
  moving: boolean;
  acts: NodeActs;
  captions: ReadonlyMap<string, string>;
}

function nodeLabel(n: GraphNode, onPath: boolean, cls: TrafficClass, act: NodeAct | null): string {
  const parts: string = `${n.label}, ${KIND_COPY[n.kind]}, ${reachCopy(n).label}`;
  const path: string = onPath ? `, on the ${CLASS_COPY[cls].label} path` : '';
  return `${parts}${path}${act === null ? '' : `. Press Enter to ${act.hint}`}`;
}

export function flowElements(input: FlowInput): { nodes: TopologyFlowNode[]; edges: TopologyFlowEdge[] } {
  const { graph, cls, chosenId, pathNodes, pathEdges, draining, frame, moving, acts, captions } = input;
  const phone: boolean = frame === 'phone';
  const size: Size = phone ? CARD.phone : CARD.wide;
  const list: GraphNode[] = [...graph.nodes.values()].sort((a: GraphNode, b: GraphNode): number => a.z - b.z || a.y - b.y);
  const at: Map<string, Point> = placeNodes(list, frame);
  const nodes: TopologyFlowNode[] = list.map((n: GraphNode): TopologyFlowNode => {
    const [x, y] = at.get(n.id) as Point;
    const onPath: boolean = pathNodes.has(n.id);
    return {
      id: n.id, type: 'topology', position: { x: x - size.halfW, y: y - size.halfH },
      width: size.halfW * 2, height: size.halfH * 2,
      draggable: false, selectable: false, connectable: false, focusable: true,
      ariaLabel: nodeLabel(n, onPath, cls, acts.of(n)),
      data: { node: n, onPath, dimmed: chosenId !== null && !onPath, chosen: n.id === chosenId, phone },
    };
  });
  // What a caption must stay clear of: every card with its tags, and each caption placed before it.
  const drawn: Drawn[] = list.map((n: GraphNode): Drawn => ({ at: at.get(n.id) as Point, size: { halfW: size.halfW + CLEARANCE, halfH: size.halfH + TAG_HANG } }));
  const captionOn = (id: string, geometry: EdgeGeometry): EdgeCaption | null => {
    const text: string | undefined = captions.get(id);
    if (text === undefined || phone) return null;
    const room: Size = captionSize(text);
    const spot: Point | null = clearSpot(geometry.along, room, drawn);
    if (spot === null) return null;
    drawn.push({ at: spot, size: room });
    return { text, at: spot };
  };
  const geometries: Map<string, EdgeGeometry> = new Map([...graph.edges.values()].map((e): [string, EdgeGeometry] => {
    const a: Point = at.get(e.source) as Point;
    const b: Point = at.get(e.target) as Point;
    const others: Point[] = list.filter((n: GraphNode): boolean => n.id !== e.source && n.id !== e.target).map((n: GraphNode): Point => at.get(n.id) as Point);
    return [e.id, edgeGeometry(a, b, others, size)];
  }));
  // One on the chosen path is what that path waits on, whatever else would work.
  const detoured: ReadonlySet<string> = new Set([...graph.edges.values()].filter((e): boolean => !pathEdges.has(e.id) && carriedAnotherWay(graph, e)).map((e): string => e.id));
  // Crosses are always drawn, so they take their places before the captions.
  const marks: Map<string, Point> = new Map();
  for (const e of graph.edges.values()) {
    if (e.state !== 'failed' || detoured.has(e.id)) continue;
    const geometry: EdgeGeometry = geometries.get(e.id) as EdgeGeometry;
    const spot: Point = clearSpot(geometry.along, MARK, drawn) ?? geometry.mid;
    drawn.push({ at: spot, size: MARK });
    marks.set(e.id, spot);
  }
  const edges: TopologyFlowEdge[] = [...graph.edges.values()].map((e): TopologyFlowEdge => {
    const onPath: boolean = pathEdges.has(e.id);
    const geometry: EdgeGeometry = geometries.get(e.id) as EdgeGeometry;
    return {
      id: e.id, source: e.source, target: e.target, type: 'topology', selectable: false, focusable: false,
      zIndex: onPath ? 1 : 0,
      data: {
        edge: e, geometry, onPath, draining: draining.has(e.id),
        offPath: chosenId !== null && e.state === 'active' && !onPath, moving, labelled: !phone, caption: captionOn(e.id, geometry), mark: marks.get(e.id) ?? null, detoured: detoured.has(e.id),
      },
    };
  });
  return { nodes, edges };
}
