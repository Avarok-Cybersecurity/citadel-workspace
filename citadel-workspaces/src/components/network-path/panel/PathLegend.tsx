/** What the graph's lines, dots and marks mean, folded away under "Legend". */
import { Server } from 'lucide-react';
import { Cloud, HeartHandshake, Waypoints } from '@/components/network-path/network-path-icons';
import { SECTION_HEADING } from './panel-styles';

function Line({ width, dash, colour }: { width: number; dash: string; colour: string }): JSX.Element {
  return (
    <svg className="h-[10px] w-[30px] shrink-0" viewBox="0 0 30 10" aria-hidden="true">
      <path d="M2 5h26" stroke={colour} strokeWidth={width} strokeDasharray={dash} fill="none" strokeLinecap="round" />
    </svg>
  );
}

const MUTED: string = 'hsl(var(--muted-foreground))';
const ROWS: readonly [JSX.Element, string][] = [
  [<Line key="a" width={3.5} dash="7 5" colour="hsl(var(--success-emphasis))" />, 'Path in use (this tab)'],
  [<Line key="b" width={2} dash="7 5" colour="hsl(var(--warning-emphasis))" />, 'Active · colour = quality'],
  [<Line key="c" width={2} dash="2 4" colour={MUTED} />, 'Standby'],
  [<Line key="d" width={2} dash="5 4" colour={MUTED} />, 'Candidate'],
  [<Line key="e" width={2} dash="4 4" colour="hsl(var(--destructive))" />, 'Failed ×'],
  [<svg key="f" className="h-[10px] w-[30px] shrink-0" viewBox="0 0 30 10" aria-hidden="true"><circle cx="8" cy="5" r="3" fill="hsl(var(--success-emphasis))" /><circle cx="20" cy="5" r="3" fill="hsl(var(--success-emphasis))" /></svg>, 'Speed = throughput'],
  [<HeartHandshake key="g" className="h-[14px] w-[14px] text-success-emphasis" aria-hidden="true" />, 'Volunteer relay'],
  [<Waypoints key="h" className="h-[14px] w-[14px]" aria-hidden="true" />, 'Transformer (VPS)'],
  [<Cloud key="i" className="h-[14px] w-[14px]" aria-hidden="true" />, 'Cloudflare TURN'],
  [<Server key="j" className="h-[14px] w-[14px]" aria-hidden="true" />, 'Workspace server'],
];

export function PathLegend(): JSX.Element {
  return (
    <details data-testid="np-legend">
      <summary className={`${SECTION_HEADING} mb-0 flex min-h-[28px] cursor-pointer items-center max-md:min-h-[44px] rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>Legend</summary>
      <div className="mt-[6px] grid grid-cols-2 gap-x-[10px] gap-y-[6px] text-[12px] text-foreground">
        {ROWS.map(([mark, words]) => <div key={words} className="flex items-center gap-[6px]">{mark}<span>{words}</span></div>)}
      </div>
    </details>
  );
}
