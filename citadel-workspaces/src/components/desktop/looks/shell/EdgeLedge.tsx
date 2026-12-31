/** Stage two of a hold at an edge, drawn: the ledge that says where holding on leads, filling as it is held. */
import type { CSSProperties } from 'react';
import { ArrowUp, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { HOLD_FILL_MS, ledgeRect, type HoldZone } from '@/lib/desktop/edge-hold';
import type { Area, Rect } from '@/lib/desktop/window-types';
import { besideIn, type StripPlace, type StripShell } from '../../strip-shell';

export function EdgeLedge({ zone, area, strip }: { zone: HoldZone; area: Area; strip: StripShell }): JSX.Element {
  const rect: Rect = ledgeRect(zone, area);
  const beside: StripPlace | null = zone === 'top' ? null : besideIn(strip, zone);
  const full: boolean = zone !== 'top' && beside === null && strip.full;
  const to: string = zone === 'top' ? 'The organisation' : beside?.name ?? (full ? 'As many desktops as fit' : 'New desktop');
  const Glyph: typeof Plus = zone === 'top' ? ArrowUp : beside === null ? Plus : zone === 'left' ? ChevronLeft : ChevronRight;
  return (
    <div className="desk-ledge" role="status" data-zone={zone} data-testid="desk-ledge" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, '--fill': `${HOLD_FILL_MS}ms` } as CSSProperties}>
      {!full && <span aria-hidden="true" className="desk-ledge-fill" />}
      <span aria-hidden="true" className="desk-ledge-glyph"><Glyph className="h-[20px] w-[20px]" /></span>
      <span className="desk-ledge-words"><span>{full ? 'The strip is full' : 'Keep holding'}</span><strong>{to}</strong>{zone !== 'top' && !full && <span>{beside === null ? 'Only you' : beside.place === null ? 'Private' : 'Yours, in this place'}</span>}</span>
    </div>
  );
}
