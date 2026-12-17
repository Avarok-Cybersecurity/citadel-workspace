/**
 * The graph as React Flow's nodes and edges: each card placed by the agent's layout, each line
 * given its geometry and how it is drawn now (on the chosen peer's path for this tab, draining
 * after a switch, dimmed beside the path).
 */
import { CLASS_COPY, KIND_COPY, NAT_COPY } from '@/lib/network-path/copy';
import { CARD, edgeGeometry, placeNodes, type Point, type Size } from '@/lib/network-path/layout';
import type { GraphNode, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import type { TopologyFlowEdge } from './TopologyEdgeLine';
import type { TopologyFlowNode } from './TopologyNodeCard';

export interface FlowInput {
  graph: TopologyGraph;
  cls: TrafficClass;
  chosenId: string | null;
  pathNodes: ReadonlySet<string>;
  pathEdges: ReadonlySet<string>;
  draining: ReadonlySet<string>;
  phone: boolean;
  moving: boolean;
}

function nodeLabel(n: GraphNode, onPath: boolean, cls: TrafficClass): string {
  const parts: string = `${n.label}, ${KIND_COPY[n.kind]}, ${NAT_COPY[n.nat_behaviour].label}`;
  const path: string = onPath ? `, on the ${CLASS_COPY[cls].label} path` : '';
  return `${parts}${path}${n.kind === 'peer' ? '. Press Enter to show this peer\'s paths' : ''}`;
}

export function flowElements(input: FlowInput): { nodes: TopologyFlowNode[]; edges: TopologyFlowEdge[] } {
  const { graph, cls, chosenId, pathNodes, pathEdges, draining, phone, moving } = input;
  const size: Size = phone ? CARD.phone : CARD.wide;
  const list: GraphNode[] = [...graph.nodes.values()].sort((a: GraphNode, b: GraphNode): number => a.z - b.z || a.y - b.y);
  const at: Map<string, Point> = placeNodes(list, phone);
  const nodes: TopologyFlowNode[] = list.map((n: GraphNode): TopologyFlowNode => {
    const [x, y] = at.get(n.id) as Point;
    const onPath: boolean = pathNodes.has(n.id);
    return {
      id: n.id, type: 'topology', position: { x: x - size.halfW, y: y - size.halfH },
      width: size.halfW * 2, height: size.halfH * 2,
      draggable: false, selectable: false, connectable: false, focusable: true,
      ariaLabel: nodeLabel(n, onPath, cls),
      data: { node: n, onPath, dimmed: chosenId !== null && !onPath, chosen: n.id === chosenId, phone },
    };
  });
  const edges: TopologyFlowEdge[] = [...graph.edges.values()].map((e): TopologyFlowEdge => {
    const a: Point = at.get(e.source) as Point;
    const b: Point = at.get(e.target) as Point;
    const others: Point[] = list.filter((n: GraphNode): boolean => n.id !== e.source && n.id !== e.target).map((n: GraphNode): Point => at.get(n.id) as Point);
    const onPath: boolean = pathEdges.has(e.id);
    return {
      id: e.id, source: e.source, target: e.target, type: 'topology', selectable: false, focusable: false,
      zIndex: onPath ? 1 : 0,
      data: {
        edge: e, geometry: edgeGeometry(a, b, others, size), onPath, draining: draining.has(e.id),
        offPath: chosenId !== null && e.state === 'active' && !onPath, moving, labelled: !phone,
      },
    };
  });
  return { nodes, edges };
}
