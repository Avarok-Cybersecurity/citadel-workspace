/**
 * One link of the graph. Its look says its state (active, standby, candidate, degraded, failed): a
 * degraded link, carrying traffic below its floor, is drawn in the warning colour; the in-use path is drawn wide with a glow and labelled with its
 * transport and round trip, the old path drains for a moment after a switch, and a failed link
 * carries an ×. Dots run along active links at a speed set by throughput, at the Full motion tier only.
 *
 * The line is drawn from the geometry the canvas worked out (lib/network-path/layout), not from
 * React Flow's handles, so it leaves each card on the side that crosses fewest other cards.
 */
import { memo, type MemoExoticComponent } from 'react';
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import { Lock, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ms, TRANSPORT_COPY } from '@/lib/network-path/copy';
import { dotSpeed, type EdgeGeometry, type Point } from '@/lib/network-path/layout';
import type { GraphEdge } from '@/lib/network-path/model';

/** Words on a line, and the place on it that covers nothing else. */
export interface EdgeCaption { text: string; at: Point }

export interface TopologyEdgeData extends Record<string, unknown> {
  edge: GraphEdge;
  geometry: EdgeGeometry;
  onPath: boolean;
  draining: boolean;
  /** A peer is chosen and this active link is not on its path. */
  offPath: boolean;
  /** Full motion tier: the dash flows and dots run. */
  moving: boolean;
  /** Labels are left out on a phone, where they would cover the cards. */
  labelled: boolean;
  /** What to say on the line while it is not on the chosen path; null for nothing, or where nothing would fit. */
  caption: EdgeCaption | null;
  /** Did not open, and its traffic goes another way (lib/network-path/detour): drawn quietly, with no cross. */
  detoured: boolean;
  /** Where a failed link's cross stands; null for a link that has not failed, or is `detoured`. */
  mark: Point | null;
}

export type TopologyFlowEdge = Edge<TopologyEdgeData, 'topology'>;

/** Dots on a link: more on the in-use path, more for more throughput. */
function dotCount(e: GraphEdge, onPath: boolean, shownActive: boolean): number {
  if (!shownActive) return 0;
  return onPath ? Math.min(5, 2 + Math.round((e.metrics.throughputKbps ?? 0) / 12_000)) : 1;
}

function TopologyEdgeLineInner({ id, data }: EdgeProps<TopologyFlowEdge>): JSX.Element | null {
  if (data === undefined) return null;
  const { edge: e, geometry: g, onPath, draining, offPath, moving, labelled, caption, mark, detoured } = data;
  const q: string = e.state === 'degraded' ? 'poor' : 'good';
  const state: string = detoured ? 'detoured' : draining && e.state !== 'active' && e.state !== 'degraded' ? 'active' : e.state === 'degraded' ? 'active' : e.state;
  const shownActive: boolean = state === 'active';
  const lineLength: number = Math.hypot(g.end[0] - g.start[0], g.end[1] - g.start[1]) * 1.2;
  const lap: number = lineLength / dotSpeed(e.metrics.throughputKbps);
  const dots: number = moving ? dotCount(e, onPath, shownActive) : 0;
  return (
    <g data-testid="np-edge" data-state={e.state} data-detoured={detoured} data-on-path={onPath}>
      <path d={g.d} className={cn('np-glow', q, onPath && 'on-path')} />
      <BaseEdge
        id={id}
        path={g.d}
        interactionWidth={16}
        className={cn('np-edge', state, shownActive && q, shownActive && moving && 'flowing', onPath ? 'on-path' : draining ? 'draining' : offPath && 'off-path')}
        style={{ ['--np-dur' as string]: `${(32 / dotSpeed(e.metrics.throughputKbps)).toFixed(2)}s` }}
      />
      <circle className="np-end" cx={g.start[0]} cy={g.start[1]} r={3.5} />
      <circle className="np-end" cx={g.end[0]} cy={g.end[1]} r={3.5} />
      {Array.from({ length: dots }, (_: unknown, i: number): JSX.Element => (
        <circle key={i} className={cn('np-dot', q)} r={onPath ? 3.2 : 2.4} opacity={onPath ? 1 : 0.4}>
          <animateMotion dur={`${lap.toFixed(2)}s`} begin={`${(-(i / dots) * lap).toFixed(2)}s`} repeatCount="indefinite" path={g.d} />
        </circle>
      ))}
      <EdgeLabelRenderer>
        {mark !== null ? (
          <span aria-hidden="true" data-testid="np-edge-cross" className="pointer-events-none absolute grid h-[20px] w-[20px] place-items-center rounded-full border-[1.5px] border-destructive bg-card text-destructive-emphasis"
            style={{ transform: `translate(-50%, -50%) translate(${mark[0]}px, ${mark[1]}px)` }}>
            <X className="h-[12px] w-[12px]" />
          </span>
        ) : labelled && (onPath || draining) ? (
          <span data-testid="np-edge-label" className={cn('pointer-events-none absolute flex items-center gap-[4px] whitespace-nowrap rounded-full border border-border bg-card px-[7px] py-[2px] text-xs font-medium text-foreground shadow-sm', draining && 'border-dashed opacity-75')}
            style={{ transform: `translate(-50%, -50%) translate(${g.mid[0]}px, ${g.mid[1]}px)` }}>
            {draining ? 'draining…' : <><Lock className="h-[12px] w-[12px] text-success-emphasis" aria-hidden="true" />{TRANSPORT_COPY[e.transport]}{ms(e.metrics.rttMs) === null ? '' : ` · ${ms(e.metrics.rttMs) ?? ''}`}</>}
          </span>
        ) : caption !== null ? (
          <span data-testid="np-edge-caption" className="pointer-events-none absolute whitespace-nowrap rounded-full border border-border bg-card px-[7px] py-[1px] text-xs font-medium tabular-nums text-foreground shadow-sm"
            style={{ transform: `translate(-50%, -50%) translate(${caption.at[0]}px, ${caption.at[1]}px)` }}>{caption.text}</span>
        ) : null}
      </EdgeLabelRenderer>
    </g>
  );
}

export const TopologyEdgeLine: MemoExoticComponent<typeof TopologyEdgeLineInner> = memo(TopologyEdgeLineInner);
