/**
 * One of the agent's paths: its place in the agent's order, kind, status (below the quality floor in
 * red), the hops it takes (a green heart for a volunteer, the Transformer mark for our relays, a
 * relay's flag, region and address when the agent reported them, the address's IPs in a popover), its
 * live figures (a figure not measured is left out, never shown as zero), and the one thing it
 * offers: "Use this path" or, in use under Auto, "Pin this path".
 */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { HeartHandshake, Pin, Waypoints } from '@/components/network-path/network-path-icons';
import { CountryFlag } from '@/components/network-path/CountryFlag';
import { RelayAddress } from '@/components/network-path/RelayAddress';
import { Fragment } from 'react';
import { cn } from '@/lib/utils';
import { CATEGORY_COPY, DETOUR_COPY, hopName, ms, noConnectionLine, percent, STATUS_COPY, throughput } from '@/lib/network-path/copy';
import type { GraphNode } from '@/lib/network-path/model';
import type { PathRowView } from '@/lib/network-path/selection';
import { PILL_MANUAL, SMALL_BUTTON } from './panel-styles';

const STATUS_TONE: Readonly<{ [K in PathRowView['status'] | 'use']: string }> = {
  use: 'bg-success/10 text-success-emphasis',
  failed: 'bg-destructive/12 text-destructive-emphasis',
  floor: 'bg-destructive/12 text-destructive-emphasis',
  ok: 'bg-surface text-muted-foreground',
  candidate: 'bg-surface text-muted-foreground',
  detour: 'bg-surface text-muted-foreground',
};
const BADGE: string = 'whitespace-nowrap rounded-full px-[6px] text-xs font-semibold leading-[17px]';

function Hop({ node }: { node: GraphNode }): JSX.Element {
  return (
    <span className="inline-flex items-center gap-[3px]">
      {node.kind === 'transformer' && <Waypoints className="h-[12px] w-[12px]" aria-label="Transformer" />}
      {node.kind === 'volunteer' && <HeartHandshake className="h-[12px] w-[12px] text-success-emphasis" aria-label="Volunteer" />}
      <CountryFlag code={node.country} />
      {hopName(node.kind, node.label)}{node.region !== null && ` (${node.region})`}
      {node.address !== null && <RelayAddress host={node.address} ips={node.ips} size="inline" />}
    </span>
  );
}

function Figures({ row }: { row: PathRowView }): JSX.Element {
  if (row.status === 'detour') return <span data-testid="np-row-figures">{noConnectionLine(row.failure)}. {DETOUR_COPY}</span>;
  if (row.down) return <span data-testid="np-row-figures">{row.status === 'failed' ? noConnectionLine(row.failure) : 'Not established yet'}</span>;
  const m: PathRowView['metrics'] = row.metrics;
  const jitter: string | null = ms(m.jitterMs);
  const rtt: string | null = ms(m.rttMs);
  // Each figure with whether the agent judged it past the class's floor; only those turn red.
  const figures: { text: string; breach: boolean }[] = [
    rtt === null ? null : { text: rtt, breach: row.breaches?.rtt === true },
    jitter === null ? null : { text: `${jitter} jitter`, breach: row.breaches?.jitter === true },
    m.lossPct === null ? null : { text: `${percent(m.lossPct) ?? ''} loss`, breach: row.breaches?.loss === true },
    m.throughputKbps === null ? null : { text: throughput(m.throughputKbps) ?? '', breach: false },
  ].filter((f): f is { text: string; breach: boolean } => f !== null);
  if (figures.length === 0) return <span data-testid="np-row-figures">Not measured yet</span>;
  return (
    <span data-testid="np-row-figures">
      {figures.map((f, i: number) => (
        <Fragment key={f.text}>
          {i > 0 && ' · '}
          <span data-breach={f.breach} className={cn(f.breach && 'font-semibold text-destructive-emphasis')}>{f.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

interface PathRowItemProps {
  row: PathRowView;
  /** Null while nothing can be asked. */
  onAct: ((row: PathRowView) => void) | null;
  /** Why the agent refused to pin this kind of path, when it just did, and how to put it away. */
  refusal: { reason: string; dismiss: () => void } | null;
}

export function PathRowItem({ row, onAct, refusal }: PathRowItemProps): JSX.Element {
  const showStatus: boolean = !row.inUse || row.status !== 'ok';
  return (
    <li data-testid="np-path-row" data-in-use={row.inUse} data-status={row.status} data-pinned={row.pinned}
      className={cn('grid gap-[3px] rounded-[10px] border px-[10px] py-[8px] text-[12px]', row.inUse ? 'border-primary-accent bg-primary/5' : 'border-border')}>
      <div className="flex flex-wrap items-center gap-[6px]">
        <span className="min-w-[20px] font-semibold tabular-nums text-muted-foreground">#{row.place}</span>
        <b className="mr-auto text-[13px] font-semibold text-foreground">{CATEGORY_COPY[row.category]}</b>
        {row.inUse && <span className={cn(BADGE, STATUS_TONE.use)}>{STATUS_COPY.use}</span>}
        {showStatus && <span className={cn(BADGE, row.status === 'floor' && 'whitespace-normal', STATUS_TONE[row.status])}>{STATUS_COPY[row.status]}{row.status === 'floor' && row.breach !== null && `: ${row.breach}`}</span>}
        {row.pinned && <span className={PILL_MANUAL}><Pin className="h-[12px] w-[12px]" aria-hidden="true" />chosen by you</span>}
      </div>
      <div className="flex flex-wrap items-center gap-[4px] text-muted-foreground">
        {row.hops.map((n: GraphNode, i: number) => <Fragment key={n.id}>{i > 0 && <span aria-hidden="true">→</span>}<Hop node={n} /></Fragment>)}
        <span>· {row.transports}</span>
      </div>
      <div className="flex flex-wrap items-center gap-[8px] tabular-nums text-muted-foreground">
        <Figures row={row} />
        {row.action !== null && (
          <button type="button" className={cn(SMALL_BUTTON, 'ml-auto')} disabled={onAct === null} onClick={(): void => onAct?.(row)} data-testid={`np-row-${row.action}`}>
            {row.action === 'pin' ? <><Pin className="h-[12px] w-[12px]" aria-hidden="true" />Pin this path</> : 'Use this path'}
          </button>
        )}
      </div>
      {refusal !== null && (
        <div data-testid="np-row-refusal">
          <RecoveryNotice className="text-[12px]" title="Not pinned" message={`${refusal.reason}. The path stays in Auto; choose another path to pin.`}
            recovery={recovery('network-path.pin-refused', { dismiss: refusal.dismiss })} />
        </div>
      )}
    </li>
  );
}
