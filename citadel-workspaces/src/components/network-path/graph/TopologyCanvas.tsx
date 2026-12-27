/**
 * The live graph: pan by dragging, zoom by wheel or pinch, the controls, a minimap in the wide dialog
 * in a corner no card reaches (lib/network-path/minimap.ts), and the keyboard (Tab between cards,
 * Enter to act on one, + and − to zoom, 0 to fit, arrows to pan). What acting on a card does is the
 * caller's (`acts`): the dialog shows a peer's paths, Settings opens the card's details. The chosen
 * peer's path for the open tab is drawn over everything else.
 * Built on React Flow, which loads with the dialog and never with the app.
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type FocusEvent } from 'react';
import { MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type EdgeTypes, type Node, type NodeTypes, type ReactFlowInstance, type Viewport } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import '../network-path.css';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { cn } from '@/lib/utils';
import type { GraphFrame } from '@/lib/network-path/layout';
import { cardBoxes, MINIMAP, minimapCorner, type MinimapCorner } from '@/lib/network-path/minimap';
import type { GraphNode, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import { graphNews } from '@/lib/network-path/graph';
import type { PathOption } from '@/lib/network-path/paths';
import { flowElements } from './flow-elements';
import type { NodeAct, NodeActs } from './node-acts';
import { GraphControls } from './GraphControls';
import { GraphTooltip, type TipPlacement } from './GraphTooltip';
import { TopologyEdgeLine, type TopologyFlowEdge } from './TopologyEdgeLine';
import { TopologyNodeCard, type TopologyFlowNode } from './TopologyNodeCard';
import { useDraining, useFlash } from './use-canvas-motion';
import { followFingers, type Grip, type ZoomRange } from '@/lib/network-path/finger-view';
import { useCanvasSize } from './use-canvas-size';
import { useFingerPan } from './use-finger-pan';
import { useViews, type Margins, type Views } from './use-views';
import { useSteadyElements } from './use-steady-elements';

export interface TopologyCanvasProps {
  graph: TopologyGraph;
  cls: TrafficClass;
  chosenId: string | null;
  path: PathOption | null;
  phone: boolean;
  /** Full motion tier: dashes flow, dots run, the old path drains, the canvas flashes on news. */
  moving: boolean;
  acts: NodeActs;
  /** A line's own words, by edge id, for links off the chosen path. */
  captions: ReadonlyMap<string, string>;
  /** Whether a wheel and a finger dragged up or down over the graph are its own, or scroll the page it is part of. */
  scrolls: 'graph' | 'page';
}

const NODE_TYPES: NodeTypes = { topology: TopologyNodeCard };
const EDGE_TYPES: EdgeTypes = { topology: TopologyEdgeLine };
const PAN_STEP: number = 40;
const ZOOM: ZoomRange = { min: 0.25, max: 2.5 };
/** Room for the controls (left on a wide screen, below on a phone) and the cards' NAT tags above them. */
const MARGINS_WIDE: Margins = { top: 44, right: 24, bottom: 24, left: 58 };
const MARGINS_PHONE: Margins = { top: 22, right: 10, bottom: 60, left: 10 };
/** How large a view may be set; fingers and buttons may go further. */
const SET_ZOOM: ZoomRange = { min: ZOOM.min, max: 1.25 };

function Canvas({ graph, cls, chosenId, path, phone, moving, acts, captions, scrolls }: TopologyCanvasProps): JSX.Element {
  const flow: ReactFlowInstance<TopologyFlowNode, TopologyFlowEdge> = useReactFlow<TopologyFlowNode, TopologyFlowEdge>();
  const [tip, setTip] = useState<TipPlacement | null>(null);
  const pathNodes: ReadonlySet<string> = useMemo(() => new Set(path?.nodeIds ?? []), [path]);
  const pathEdges: ReadonlySet<string> = useMemo(() => new Set(path?.edges.map((e) => e.id) ?? []), [path]);
  const failed: (id: string) => boolean = useCallback((id: string): boolean => graph.edges.get(id)?.state === 'failed', [graph]);
  const draining: ReadonlySet<string> = useDraining(pathEdges, `${chosenId ?? ''}|${cls}`, failed, moving);
  const flash: boolean = useFlash(useMemo((): string => graphNews(graph), [graph]), moving);
  const frame: GraphFrame = phone ? 'phone' : scrolls === 'page' ? 'page' : 'dialog';
  const built: { nodes: TopologyFlowNode[]; edges: TopologyFlowEdge[] } = useMemo(
    () => flowElements({ graph, cls, chosenId, pathNodes, pathEdges, draining, frame, moving, acts, captions }),
    [graph, cls, chosenId, pathNodes, pathEdges, draining, frame, moving, acts, captions],
  );
  const nodes: TopologyFlowNode[] = useSteadyElements(built.nodes);
  const inPage: boolean = scrolls === 'page';
  const views: Views = useViews({ graph, nodes, margins: phone ? MARGINS_PHONE : MARGINS_WIDE, zoom: SET_ZOOM, readable: phone && inPage });
  const { ref, width, height } = useCanvasSize(views.open, phone);
  const fit = (): void => views.fit(width, height);
  useFingerPan(ref, inPage, useCallback((from: Grip, to: Grip): void => { void flow.setViewport(followFingers(flow.getViewport(), from, to, ZOOM)); }, [flow]));
  const { edges } = built;
  const view: Viewport = useViewport();
  const corner: MinimapCorner | null = useMemo(() => minimapCorner(cardBoxes(nodes, view), { width, height }), [nodes, view, width, height]);
  const local = (x: number, y: number): [number, number] => {
    const box: DOMRect | undefined = ref.current?.getBoundingClientRect();
    return box === undefined ? [x, y] : [x - box.left, y - box.top];
  };
  const tipAtNode = (id: string, pinned: boolean): void => {
    const el: Element | null | undefined = ref.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    const r: DOMRect = el.getBoundingClientRect();
    const [x, y] = local(r.left + r.width / 2, r.top);
    setTip({ target: { kind: 'node', id }, x, y, pinned });
  };
  const actOnNode = (id: string): void => {
    const node: GraphNode | undefined = graph.nodes.get(id);
    const act: NodeAct | null = node === undefined ? null : acts.of(node);
    if (act !== null) { setTip(null); act.run(); return; }
    if (tip?.pinned === true && tip.target.id === id) setTip(null); else tipAtNode(id, true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const nodeEl: Element | null = (event.target as Element).closest('.react-flow__node');
    const id: string | null = nodeEl?.getAttribute('data-id') ?? null;
    if ((isEnterCommit(event) || event.key === ' ') && id !== null) { event.preventDefault(); actOnNode(id); return; }
    const pan: Readonly<Record<string, [number, number]>> = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] };
    if (event.key === '+' || event.key === '=') void flow.zoomIn();
    else if (event.key === '-' || event.key === '_') void flow.zoomOut();
    else if (event.key === '0') fit();
    else if (pan[event.key] !== undefined && id === null) { const v: Viewport = flow.getViewport(); void flow.setViewport({ ...v, x: v.x + pan[event.key][0], y: v.y + pan[event.key][1] }); }
    else return;
    event.preventDefault();
  };
  const onFocus = (event: FocusEvent<HTMLDivElement>): void => {
    const id: string | null | undefined = (event.target as Element).closest('.react-flow__node')?.getAttribute('data-id');
    if (id) tipAtNode(id, false);
  };
  const unpinnedOnly = (): void => setTip((t: TipPlacement | null): TipPlacement | null => (t?.pinned === true ? t : null));

  return (
    // The canvas itself takes focus so the keyboard can pan and zoom it (arrows, + and −, 0), as a
    // scrolling box must; its cards are the focusable items inside.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex
    <div ref={ref} tabIndex={0} role="group" aria-roledescription="network graph" data-testid="np-canvas"
      aria-label={`Network graph. Tab to move between cards, Enter to ${acts.enterTo}, plus and minus to zoom, 0 to fit, arrow keys to pan.`}
      onKeyDown={onKeyDown} onFocus={onFocus} onBlur={unpinnedOnly}
      className={cn('np-canvas np-dots relative h-full min-h-0 overflow-hidden bg-background bg-[length:22px_22px] outline-none transition-shadow duration-300 focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--ring))]', scrolls === 'page' && 'np-in-page', flash && 'np-flash')}>
      <ReactFlow<TopologyFlowNode, TopologyFlowEdge>
        nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
        minZoom={ZOOM.min} maxZoom={ZOOM.max}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable edgesFocusable={false}
        zoomOnScroll={scrolls === 'graph'} preventScrolling={scrolls === 'graph'} panOnDrag
        zoomOnDoubleClick={false} proOptions={{ hideAttribution: true }}
        onNodeClick={(_e: React.MouseEvent, n: Node): void => actOnNode(n.id)}
        onNodeMouseEnter={(_e: React.MouseEvent, n: Node): void => { if (tip?.pinned !== true) tipAtNode(n.id, false); }}
        onNodeMouseLeave={unpinnedOnly}
        onEdgeMouseMove={(e: React.MouseEvent, edge): void => { if (tip?.pinned !== true) { const [x, y] = local(e.clientX, e.clientY); setTip({ target: { kind: 'edge', id: edge.id }, x, y, pinned: false }); } }}
        onEdgeMouseLeave={unpinnedOnly}
        onEdgeClick={(e: React.MouseEvent, edge): void => { const [x, y] = local(e.clientX, e.clientY); setTip({ target: { kind: 'edge', id: edge.id }, x, y, pinned: true }); }}
        onPaneClick={(): void => setTip(null)}
        onMoveStart={(): void => setTip(null)}
      >
        {frame === 'dialog' && corner !== null && <MiniMap pannable ariaLabel={null} className="np-minimap" position={corner} style={MINIMAP} nodeClassName={(n: TopologyFlowNode): string => (n.data.onPath ? 'np-mm-on' : 'np-mm')} nodeBorderRadius={2} />}
      </ReactFlow>
      <GraphControls phone={phone} onZoomIn={(): void => { void flow.zoomIn(); }} onZoomOut={(): void => { void flow.zoomOut(); }} onFit={fit} />
      {tip !== null && <GraphTooltip graph={graph} tip={tip} detoured={edges.some((e: TopologyFlowEdge): boolean => e.id === tip.target.id && e.data?.detoured === true)} width={width} height={height} />}
    </div>
  );
}

export function TopologyCanvas(props: TopologyCanvasProps): JSX.Element {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
