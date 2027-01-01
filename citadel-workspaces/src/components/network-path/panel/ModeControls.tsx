/**
 * Auto or Manual for this peer and class, what each means, "If it works, it stays", and the
 * agent's warning about the path. A route the person chose says so, and says when it stopped working
 * and another is used until it is back. The one press back to automatic is in whichever is drawn.
 */
import { AlertTriangle } from 'lucide-react';
import { Pin } from '@/components/network-path/network-path-icons';
import { cn } from '@/lib/utils';
import { CLASS_COPY, KEPT_ROUTE_COPY, modeRule, ms, WARNING_COPY } from '@/lib/network-path/copy';
import { ChosenRouteLine } from '@/components/network-path/ChosenRouteLine';
import type { TrafficClass } from '@/lib/network-path/model';
import type { PanelView } from '@/lib/network-path/selection';
import { CHOSEN_ROUTE_COPY } from '@/lib/ice-servers/chat-path-copy';
import { PILL_MANUAL, SMALL_BUTTON } from './panel-styles';

interface ModeControlsProps {
  view: PanelView;
  cls: TrafficClass;
  peerLabel: string;
  /** Null while nothing can be asked: the agent cannot switch paths, or a request is on its way. */
  onMode: ((mode: 'auto' | 'manual') => void) | null;
}

const SEG: string = 'min-h-[28px] rounded-[7px] px-[12px] text-[12.5px] font-medium max-md:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

export function ModeControls({ view, cls, peerLabel, onMode }: ModeControlsProps): JSX.Element {
  const manual: boolean = view.mode === 'manual';
  // Left for the outage, it is no longer what carries the class: the chosen route's line says so.
  const warned: boolean = view.warning !== null && !(view.overridden === true && view.warning === 'pinned_path_failing');
  return (
    <>
      <p className="m-0 text-[12px] text-muted-foreground">{CLASS_COPY[cls].what}</p>
      <div className="flex flex-wrap items-center gap-[8px]">
        <div role="group" aria-label="Path selection" className="inline-flex rounded-[9px] bg-surface p-[2px]">
          {(['auto', 'manual'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={view.mode === m} data-testid={`np-mode-${m}`}
              disabled={onMode === null || (m === 'manual' && view.inUse === null)} onClick={(): void => onMode?.(m)}
              className={cn(SEG, view.mode === m ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}>
              {m === 'auto' ? 'Auto' : 'Manual'}
            </button>
          ))}
        </div>
        {manual && <span className={PILL_MANUAL}><Pin className="h-[12px] w-[12px]" aria-hidden="true" />Manual</span>}
      </div>
      <p className="m-0 text-[12px] text-muted-foreground" data-testid="np-mode-rule">
        <b className="font-medium text-foreground">{manual ? 'Manual' : 'Auto'}</b>: {modeRule(view.mode, view.overridden)}
      </p>
      {manual && !warned && (
        <ChosenRouteLine route={{ overridden: view.overridden === true }} onBack={onMode === null ? null : (): void => onMode('auto')} className="rounded-[10px] border border-border px-[10px] py-[6px]"
          detail={view.chosenElsewhere === 'server_relay' && view.overridden !== true ? KEPT_ROUTE_COPY : null} />
      )}
      {view.floor !== null && (
        <p className="m-0 text-[12px] text-muted-foreground" data-testid="np-floor">
          <b className="font-medium text-foreground">Quality floor</b> for {CLASS_COPY[cls].label}: round trip up to {ms(view.floor.max_rtt_ms)} · loss up to {view.floor.max_loss_pct}% · jitter up to {ms(view.floor.max_jitter_ms)}
        </p>
      )}
      {view.warning !== null && warned && (
        <div role="alert" data-testid="np-pinned-warning" className="flex items-start gap-[8px] rounded-[10px] border border-warning-emphasis/45 bg-warning/10 px-[10px] py-[8px] text-[12.5px] text-foreground">
          <AlertTriangle className="mt-[2px] h-[14px] w-[14px] shrink-0 text-warning-emphasis" aria-hidden="true" />
          <div>
            {WARNING_COPY[view.warning].replace('{cls}', CLASS_COPY[cls].label).replace('{peer}', peerLabel)}
            {manual && (
              <button type="button" disabled={onMode === null} onClick={(): void => onMode?.('auto')} data-testid="route-back-to-automatic" className={cn(SMALL_BUTTON, 'mt-[6px] flex')}>
                {CHOSEN_ROUTE_COPY.back}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
