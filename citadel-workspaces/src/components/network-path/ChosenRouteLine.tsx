/**
 * "Route chosen by you", and the one press back to automatic; or that the chosen route stopped
 * working and the best one is used until it is back. The same line in the call window, a phone's
 * chat and the network path panel.
 */
import { CHOSEN_ROUTE_COPY } from '@/lib/ice-servers/chat-path-copy';
import type { ChosenRoute } from '@/lib/network-path/chosen-route';
import { cn } from '@/lib/utils';
import { SMALL_BUTTON } from './panel/panel-styles';

interface ChosenRouteLineProps {
  route: ChosenRoute;
  /** Null while it cannot be asked, or is on its way. */
  onBack: (() => void) | null;
  /** What else is known of the choice, after its sentence. */
  detail?: string | null;
  className?: string;
}

export function BackToAutomatic({ onBack, className }: { onBack: (() => void) | null; className?: string }): JSX.Element {
  return (
    <button type="button" disabled={onBack === null} onClick={(): void => onBack?.()} data-testid="route-back-to-automatic" className={cn(SMALL_BUTTON, 'shrink-0', className)}>
      {CHOSEN_ROUTE_COPY.back}
    </button>
  );
}

export function ChosenRouteLine({ route, onBack, detail = null, className }: ChosenRouteLineProps): JSX.Element {
  return (
    <div data-testid="chosen-route" data-overridden={route.overridden} className={cn('flex items-center justify-between gap-[10px] text-[12.5px] leading-[18px] text-foreground', className)}>
      <span role="status" className="min-w-0">{route.overridden ? CHOSEN_ROUTE_COPY.lost : `${CHOSEN_ROUTE_COPY.chosen}.`}{detail !== null && ` ${detail}`}</span>
      <BackToAutomatic onBack={onBack} />
    </div>
  );
}
