/**
 * The desktops in a bar: the way to the organisation, a small screen for each desktop with its
 * number (the current one filled and wider), and "+" for another, in one well. Where the bar is
 * short of room only the current one stands; the others are a key or the organisation away.
 * A window held over a marker for a moment goes there with the hand (use-window-hand.ts reads `data-desk-mark`).
 */
import { Network, Plus } from 'lucide-react';
import type { BarDesk } from '@/lib/desktop/bars/bar-state';
import type { DeskChromeProps } from '../../looks/desk-look';

export function DesksPart({ shell, desks, all }: { shell: DeskChromeProps; desks: readonly BarDesk[]; all: boolean }): JSX.Element {
  const { strip, org } = shell;
  const shown: readonly BarDesk[] = all ? desks : desks.filter((d: BarDesk): boolean => d.id === strip.current);
  return (
    <div className="sb-desks" role="group" aria-label="Your desktops" data-testid="desk-marks">
      <button type="button" className="sb-ctl" aria-pressed={org.open} aria-label="The organisation" title="The organisation (Ctrl Alt Up)" aria-keyshortcuts="Control+Alt+ArrowUp" data-testid="desk-org-button" onClick={(): void => org.set(!org.open)}><Network aria-hidden className="h-[18px] w-[18px]" /></button>
      <div className="sb-desk-row">
        {shown.map((desk: BarDesk): JSX.Element => (
          <button key={desk.id} type="button" className="sb-desk" data-desk-mark={desk.id} data-testid="desk-mark-at" aria-current={desk.current ? 'true' : undefined} aria-label={desk.words}
            onClick={(): void => { org.set(false); strip.act({ kind: 'go', to: desk.id }); }}>
            <i aria-hidden="true">{desk.number}</i><span className="sb-tip" aria-hidden="true">{desk.name}</span>
          </button>
        ))}
      </div>
      <button type="button" className="sb-ctl" disabled={strip.full} aria-label="New desktop" title={strip.full ? 'You have as many desktops as fit' : 'New desktop (Ctrl Alt N)'} aria-keyshortcuts="Control+Alt+N" data-testid="desk-new" onClick={(): void => { org.set(false); strip.act({ kind: 'new', side: 'right', temporary: true }); }}><Plus aria-hidden className="h-[18px] w-[18px]" /></button>
    </div>
  );
}
