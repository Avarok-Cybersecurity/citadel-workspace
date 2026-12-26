/**
 * The canvas's two set views: the whole graph (the fit button), and the one it opens at, which is the
 * same, or on a phone's page this device and what it uses, readable. Set at once: React Flow's own
 * `fitView` waits for its next change of cards, which on a quiet graph may be seconds away.
 */
import { useCallback, useRef } from 'react';
import { getViewportForBounds, useReactFlow, type ReactFlowInstance, type Rect } from '@xyflow/react';
import type { ZoomRange } from '@/lib/network-path/finger-view';
import type { Point, Size } from '@/lib/network-path/layout';
import type { TopologyGraph } from '@/lib/network-path/model';
import { inUseByMe, startView } from '@/lib/network-path/start-view';
import type { TopologyFlowEdge } from './TopologyEdgeLine';
import type { TopologyFlowNode } from './TopologyNodeCard';

/** What is laid over the canvas's edges, in px. */
export interface Margins { top: number; right: number; bottom: number; left: number }
interface ViewOptions { graph: TopologyGraph; nodes: readonly TopologyFlowNode[]; margins: Margins; zoom: ZoomRange; readable: boolean }
export interface Views {
  /** False while React Flow is not ready for a view. */
  open: (width: number, height: number) => boolean;
  fit: (width: number, height: number) => void;
}

const halfOf = (n: TopologyFlowNode): Size => ({ halfW: (n.width ?? 0) / 2, halfH: (n.height ?? 0) / 2 });
const centre = (n: TopologyFlowNode): Point => [n.position.x + halfOf(n).halfW, n.position.y + halfOf(n).halfH];

export function useViews({ graph, nodes, margins, zoom, readable }: ViewOptions): Views {
  const flow: ReactFlowInstance<TopologyFlowNode, TopologyFlowEdge> = useReactFlow<TopologyFlowNode, TopologyFlowEdge>();
  // Read when a view is set, not a reason to set one: a new snapshot must not move what someone panned.
  const latest: { current: { graph: TopologyGraph; nodes: readonly TopologyFlowNode[] } } = useRef({ graph, nodes });
  latest.current = { graph, nodes };
  const fit: Views['fit'] = useCallback((width: number, height: number): void => {
    const cards: readonly TopologyFlowNode[] = latest.current.nodes;
    if (cards.length === 0 || width === 0) return;
    const x: number = Math.min(...cards.map((n) => n.position.x));
    const y: number = Math.min(...cards.map((n) => n.position.y));
    const bounds: Rect = { x, y, width: Math.max(...cards.map((n) => n.position.x + (n.width ?? 0))) - x, height: Math.max(...cards.map((n) => n.position.y + (n.height ?? 0))) - y };
    const padding = { top: `${margins.top}px`, right: `${margins.right}px`, bottom: `${margins.bottom}px`, left: `${margins.left}px` } as const;
    void flow.setViewport(getViewportForBounds(bounds, width, height, zoom.min, zoom.max, padding));
  }, [flow, margins, zoom]);
  const open: Views['open'] = useCallback((width: number, height: number): boolean => {
    if (!flow.viewportInitialized || width === 0) return false;
    const [me, ...others] = inUseByMe(latest.current.graph)
      .map((id: string): TopologyFlowNode | undefined => latest.current.nodes.find((n: TopologyFlowNode): boolean => n.id === id))
      .filter((n: TopologyFlowNode | undefined): n is TopologyFlowNode => n !== undefined);
    if (!readable || me === undefined) { fit(width, height); return true; }
    void flow.setViewport(startView(centre(me), others.map(centre), halfOf(me), {
      left: margins.left, top: margins.top, width: width - margins.left - margins.right, height: height - margins.top - margins.bottom,
    }));
    return true;
  }, [flow, margins, readable, fit]);
  return { open, fit };
}
