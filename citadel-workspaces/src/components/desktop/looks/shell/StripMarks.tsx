/**
 * The desktops in a look's bar: the way to the organisation, a marker for each desktop (the current
 * one longer), and "+" for another. The same part in every look; its colours are the bar's own.
 * A window held over a marker for a moment goes there with the hand (use-window-hand.ts reads `data-desk-mark`).
 */
import { Plus, Network } from 'lucide-react';
import type { OrgSwitch, StripPlace, StripShell } from '../../strip-shell';

export function StripMarks({ strip, org }: { strip: StripShell; org: OrgSwitch }): JSX.Element {
  return (
    <div className="desk-marks" role="group" aria-label="Your desktops" data-testid="desk-marks">
      <button type="button" className="desk-mark-tool" aria-pressed={org.open} aria-label="The organisation" title="The organisation (Ctrl Alt Up)" aria-keyshortcuts="Control+Alt+ArrowUp" data-testid="desk-org-button" onClick={(): void => org.set(!org.open)}><Network aria-hidden className="h-[18px] w-[18px]" /></button>
      <div className="desk-mark-row" data-many={strip.desks.length > 6}>
        {strip.desks.map((desk: StripPlace, i: number): JSX.Element => (
          <button key={desk.id} type="button" className="desk-mark-at" data-desk-mark={desk.id} data-testid="desk-mark-at" aria-current={desk.id === strip.current && !org.open ? 'true' : undefined} title={strip.desks.length > 6 ? desk.name : undefined} aria-label={`${desk.name}, desktop ${i + 1} of ${strip.desks.length}`}
            onClick={(): void => { org.set(false); strip.act({ kind: 'go', to: desk.id }); }}>
            <span aria-hidden="true" className="desk-mark-dot" /><span aria-hidden="true" className="desk-mark-name">{desk.name}</span>
          </button>
        ))}
      </div>
      <button type="button" className="desk-mark-tool" disabled={strip.full} aria-label="New desktop" title={strip.full ? 'You have as many desktops as fit' : 'New desktop (Ctrl Alt N)'} aria-keyshortcuts="Control+Alt+N" data-testid="desk-new" onClick={(): void => { org.set(false); strip.act({ kind: 'new', side: 'right', temporary: true }); }}><Plus aria-hidden className="h-[18px] w-[18px]" /></button>
    </div>
  );
}
