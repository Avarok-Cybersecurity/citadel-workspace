/**
 * The live graph: pan by dragging, zoom by wheel or pinch, the controls, a minimap on a wide screen
 * in a corner no card reaches (lib/network-path/minimap.ts), and the keyboard (Tab between cards,
 * Enter on a peer to show its paths, + and − to zoom, 0 to fit, arrows to pan). The chosen peer's
 * path for the open tab is drawn over everything else.
 * Built on React Flow, which loads with the dialog and never with the app.
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type FocusEvent } from 'react';
import { MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type EdgeTypes, type Node, type NodeTypes, type ReactFlowInstance, type Viewport } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import '../network-path.css';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { cn } from '@/lib/utils';
import { cardBoxes, MINIMAP, minimapCorner, type MinimapCorner } from '@/lib/network-path/minimap';
import type { TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import { graphNews } from '@/lib/network-path/graph';
import type { PathOption } from '@/lib/network-path/paths';
import { flowElements } from './flow-elements';
import { GraphControls } from './GraphControls';
import { GraphTooltip, type TipPlacement } from './GraphTooltip';
import { TopologyEdgeLine, type TopologyFlowEdge } from './TopologyEdgeLine';
import { TopologyNodeCard, type TopologyFlowNode } from './TopologyNodeCard';
import { useDraining, useFlash } from './use-canvas-motion';
import { useCanvasSize } from './use-canvas-size';
import { useSteadyElements } from './use-steady-elements';

export interface TopologyCanvasProps {
  graph: TopologyGraph;
  cls: TrafficClass;
  chosenId: string | null;
  path: PathOption | null;
  phone: boolean;
  /** Full motion tier: dashes flow, dots run, the old path drains, the canvas flashes on news. */
  moving: boolean;
  onChoosePeer: (id: string) => void;
}

const NODE_TYPES: NodeTypes = { topology: TopologyNodeCard };
const EDGE_TYPES: EdgeTypes = { topology: TopologyEdgeLine };
const PAN_STEP: number = 40;
/** Room for the controls (left on a wide screen, below on a phone) and the cards' NAT tags above them. */
const FIT_WIDE = { padding: { top: '44px', right: '24px', bottom: '24px', left: '58px' }, maxZoom: 1.25 } as const;
const FIT_PHONE = { padding: { top: '22px', right: '10px', bottom: '60px', left: '10px' }, maxZoom: 1.25 } as const;

function Canvas({ graph, cls, chosenId, path, phone, moving, onChoosePeer }: TopologyCanvasProps): JSX.Element {
  const flow: ReactFlowInstance<TopologyFlowNode, TopologyFlowEdge> = useReactFlow<TopologyFlowNode, TopologyFlowEdge>();
  const [tip, setTip] = useState<TipPlacement | null>(null);
  const pathNodes: ReadonlySet<string> = useMemo(() => new Set(path?.nodeIds ?? []), [path]);
  const pathEdges: ReadonlySet<string> = useMemo(() => new Set(path?.edges.map((e) => e.id) ?? []), [path]);
  const failed: (id: string) => boolean = useCallback((id: string): boolean => graph.edges.get(id)?.state === 'failed', [graph]);
  const draining: ReadonlySet<string> = useDraining(pathEdges, `${chosenId ?? ''}|${cls}`, failed, moving);
  const flash: boolean = useFlash(useMemo((): string => graphNews(graph), [graph]), moving);
  const fitOptions: typeof FIT_WIDE | typeof FIT_PHONE = phone ? FIT_PHONE : FIT_WIDE;
  const fit: () => void = useCallback((): void => { void flow.fitView(fitOptions); }, [flow, fitOptions]);
  const { ref, width, height } = useCanvasSize(fit, phone);
  const built: { nodes: TopologyFlowNode[]; edges: TopologyFlowEdge[] } = useMemo(
    () => flowElements({ graph, cls, chosenId, pathNodes, pathEdges, draining, phone, moving }),
    [graph, cls, chosenId, pathNodes, pathEdges, draining, phone, moving],
  );
  const nodes: TopologyFlowNode[] = useSteadyElements(built.nodes);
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
    if (graph.nodes.get(id)?.kind === 'peer') { setTip(null); onChoosePeer(id); return; }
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
      aria-label="Network graph. Tab to move between cards, Enter to select a peer, plus and minus to zoom, 0 to fit, arrow keys to pan."
      onKeyDown={onKeyDown} onFocus={onFocus} onBlur={unpinnedOnly}
      className={cn('np-canvas np-dots relative h-full min-h-0 overflow-hidden bg-background bg-[length:22px_22px] outline-none transition-shadow duration-300 focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--ring))]', flash && 'np-flash')}>
      <ReactFlow<TopologyFlowNode, TopologyFlowEdge>
        nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
        fitView fitViewOptions={fitOptions} minZoom={0.25} maxZoom={2.5}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable edgesFocusable={false}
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
        {!phone && corner !== null && <MiniMap pannable ariaLabel={null} className="np-minimap" position={corner} style={MINIMAP} nodeClassName={(n: TopologyFlowNode): string => (n.data.onPath ? 'np-mm-on' : 'np-mm')} nodeBorderRadius={2} />}
      </ReactFlow>
      <GraphControls phone={phone} onZoomIn={(): void => { void flow.zoomIn(); }} onZoomOut={(): void => { void flow.zoomOut(); }} onFit={fit} />
      {tip !== null && <GraphTooltip graph={graph} tip={tip} width={width} height={height} />}
    </div>
  );
}

export function TopologyCanvas(props: TopologyCanvasProps): JSX.Element {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
