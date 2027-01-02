/**
 * How this class reaches the peer now, in one sentence, with its health and what it costs, and a
 * note when one of our Transformer relays is in the path. Announced politely when it changes.
 */
import { AlertTriangle } from 'lucide-react';
import { Waypoints } from '@/components/network-path/network-path-icons';
import { cn } from '@/lib/utils';
import { CLASS_COPY, COST_COPY, HEALTH_COPY } from '@/lib/network-path/copy';
import type { GraphNode, TrafficClass } from '@/lib/network-path/model';
import type { PathOption, PathStatus } from '@/lib/network-path/paths';
import { summaryLine } from '@/lib/network-path/summary';
import { PILL } from './panel-styles';

const TONE: Readonly<{ [K in PathStatus]: string }> = {
  ok: 'bg-success/10 text-success-emphasis',
  candidate: 'bg-warning/10 text-warning-emphasis',
  floor: 'bg-destructive/10 text-destructive-emphasis',
  failed: 'bg-destructive/10 text-destructive-emphasis',
};

/** `status` is the panel's verdict on the path in use (panelView), which includes the agent's floor breaches; `breach` names the figure. */
export function PathSummaryCard({ cls, peerLabel, path, status, breach }: { cls: TrafficClass; peerLabel: string; path: PathOption | null; status: PathStatus | null; breach: string | null }): JSX.Element {
  if (path === null || status === null) {
    return (
      <div aria-live="polite" data-testid="np-summary" className="flex items-start gap-[8px] rounded-[10px] border border-warning-emphasis/45 bg-warning/10 px-[10px] py-[8px] text-[12.5px] text-foreground">
        <AlertTriangle className="mt-[2px] h-[14px] w-[14px] shrink-0 text-warning-emphasis" aria-hidden="true" />
        <span>No {CLASS_COPY[cls].label.toLowerCase()} path to {peerLabel} has been reported yet.</span>
      </div>
    );
  }
  const transformer: GraphNode | undefined = path.via.find((n: GraphNode): boolean => n.kind === 'transformer');
  return (
    <div aria-live="polite" data-testid="np-summary" className="grid gap-[6px] rounded-[12px] bg-surface px-[12px] py-[10px]">
      <div className="flex items-center justify-between gap-[8px]">
        <span className={cn('inline-flex items-center rounded-full px-[8px] py-[1px] text-[11.5px] font-semibold', TONE[status])} data-testid="np-health">{HEALTH_COPY[status]}{status === 'floor' && breach !== null && `: ${breach}`}</span>
        <span className={PILL}>{COST_COPY[path.metrics.cost]}</span>
      </div>
      <div className="text-[13px] font-medium text-foreground">{summaryLine(cls, peerLabel, path)}</div>
      {transformer !== undefined && (
        <div className="flex items-start gap-[8px] text-[12px] text-foreground" data-testid="np-transformer-note">
          <Waypoints className="mt-[2px] h-[14px] w-[14px] shrink-0 text-primary-accent" aria-hidden="true" />
          <span>A Transformer server (our VPS relay) is in this path. It forwards encrypted packets and cannot read them.</span>
        </div>
      )}
    </div>
  );
}
