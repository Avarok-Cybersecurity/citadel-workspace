/**
 * The last minute of the session's down and up rates, drawn to the scale of the peak it names. A
 * gap longer than a refresh or two (the page was in the background) breaks the lines: what passed
 * then was not seen. Pointing at it reads the rates of that moment.
 */
import { useState, type PointerEvent } from 'react';
import { rateText } from '@/lib/network-path/map-copy';
import { HISTORY_MS, type RateAt } from '@/lib/network-path/traffic';
import { MUTED } from '../network-styles';
import { REFRESH_EVERY_MS } from './use-live-network';

const WIDTH: number = 600;
const HEIGHT: number = 56;
const GAP_MS: number = REFRESH_EVERY_MS * 4;
/** Above a line that would touch the top edge. */
const HEADROOM: number = 3;

const LINES = [
  { way: 'down', name: 'Down', stroke: 'stroke-primary-accent', dash: undefined },
  { way: 'up', name: 'Up', stroke: 'stroke-success-emphasis', dash: '5 4' },
] as const;

function pathOf(history: readonly RateAt[], way: 'up' | 'down', peak: number, x: (at: number) => number): string {
  return history.map((r: RateAt, i: number): string => {
    const start: boolean = i === 0 || r.at - history[i - 1].at > GAP_MS;
    return `${start ? 'M' : 'L'}${x(r.at).toFixed(1)} ${(HEIGHT - (r[way] / peak) * (HEIGHT - HEADROOM)).toFixed(1)}`;
  }).join('');
}

const nearest = (history: readonly RateAt[], at: number): RateAt => history.reduce((a: RateAt, b: RateAt): RateAt => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a));

export function RateGraph({ history }: { history: readonly RateAt[] }): JSX.Element {
  const [pointed, setPointed] = useState<number | null>(null);
  // Empty until two snapshots allow a rate: its place is kept, so the map below does not move.
  const now: number = history[history.length - 1]?.at ?? 0;
  const peak: number = Math.max(0, ...history.flatMap((r: RateAt): number[] => [r.up, r.down]));
  const x = (at: number): number => WIDTH * (1 - (now - at) / HISTORY_MS);
  const read: RateAt | null = pointed === null || history.length === 0 ? null : nearest(history, pointed);
  const point = (e: PointerEvent<SVGSVGElement>): void => {
    const box: DOMRect = e.currentTarget.getBoundingClientRect();
    setPointed(now - HISTORY_MS * (1 - (e.clientX - box.left) / box.width));
  };
  return (
    <figure className="m-0 rounded-[10px] bg-surface px-[12px] py-[10px]" data-testid="map-rate-graph">
      <figcaption className="flex flex-wrap items-center gap-x-[12px] gap-y-[2px] text-[12px] tabular-nums text-muted-foreground">
        <span>Last minute</span>
        {LINES.map(({ way, name, stroke, dash }): JSX.Element => (
          <span key={way} className="inline-flex items-center gap-[4px] text-foreground">
            <svg width="16" height="4" aria-hidden="true"><line x1="0" x2="16" y1="2" y2="2" className={stroke} strokeWidth="2" strokeDasharray={dash} /></svg>
            {name}{read !== null && ` ${rateText(read[way])}`}
          </span>
        ))}
        <span className="ml-auto" data-testid="map-rate-peak">{history.length === 0 ? 'Measuring…' : read === null ? `Peak ${rateText(peak)}` : `${Math.round((now - read.at) / 1000)} s ago`}</span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="mt-[6px] block h-[56px] w-full overflow-visible" role="img"
        aria-label={history.length === 0 ? 'Down and up over the last minute, being measured' : `Down and up over the last minute, peaking at ${rateText(peak)}`} onPointerMove={point} onPointerLeave={(): void => setPointed(null)}>
        <line x1="0" x2={WIDTH} y1={HEIGHT} y2={HEIGHT} className="stroke-border" vectorEffect="non-scaling-stroke" />
        {read !== null && <line x1={x(read.at)} x2={x(read.at)} y1="0" y2={HEIGHT} className="stroke-muted-foreground" vectorEffect="non-scaling-stroke" />}
        {peak > 0 && LINES.map(({ way, stroke, dash }): JSX.Element => (
          <path key={way} d={pathOf(history, way, peak, x)} fill="none" className={stroke} strokeWidth="2" strokeDasharray={dash} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className={`flex justify-between ${MUTED}`} aria-hidden="true"><span>1 min ago</span><span>Now</span></div>
    </figure>
  );
}
