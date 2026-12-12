/**
 * What the calendar is showing, and the switch between the two: just the place it was opened on, or
 * everything the member can see. The switch is in the Calendar's toolbar (it had a row of its own
 * above it); in the everything view each calendar is a button in its own colour, under the toolbar,
 * that shows or hides it, and one that cannot be read says why beside its name. Every control is
 * 44px or more.
 */
import { Layers } from 'lucide-react';
import { MapPin } from './calendar-icons';
import { cn } from '@/lib/utils';
import type { CalendarSource } from '@/lib/calendar/sources/calendar-sources';
import type { ViewMode } from '@/lib/calendar/sources/aggregate';
import type { SourceLoad } from '@/lib/calendar/sources/use-everything';
import { TINT_DOT, TINT_RING } from './tints';

export interface ShowingSwitchProps {
  readonly mode: ViewMode;
  readonly context: CalendarSource;
  readonly onMode: (mode: ViewMode) => void;
}

export interface ShowingSourcesProps {
  readonly sources: readonly CalendarSource[];
  readonly on: ReadonlySet<string>;
  /** What each source other than the context's own read came to. */
  readonly loads: ReadonlyMap<string, SourceLoad>;
  readonly onToggle: (id: string) => void;
}

const SEGMENT: string = 'flex h-[44px] min-w-[44px] items-center gap-[6px] rounded-lg px-[12px] text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function ShowingSwitch({ mode, context, onMode }: ShowingSwitchProps): JSX.Element {
  const segment = (value: ViewMode, label: string, Icon: typeof Layers): JSX.Element => (
    <button type="button" aria-pressed={mode === value} onClick={(): void => onMode(value)} data-testid={`calendar-mode-${value}`}
      className={cn(SEGMENT, 'min-w-0', mode === value ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-background hover:text-foreground')}>
      <Icon className="h-[16px] w-[16px] shrink-0" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </button>
  );
  return (
    <div className="flex min-w-0 max-w-full items-center gap-[8px]" data-testid="calendar-showing" data-mode={mode}>
      <span className="text-sm font-medium text-muted-foreground max-lg:sr-only">Showing</span>
      <div role="group" aria-label="Which events to show" className="flex min-w-0 max-w-full rounded-xl border border-border bg-muted/40 p-[2px]">
        {segment('context', `Just ${context.label}`, MapPin)}
        {segment('everything', 'Everything', Layers)}
      </div>
    </div>
  );
}

export function ShowingSources({ sources, on, loads, onToggle }: ShowingSourcesProps): JSX.Element {
  return (
    <ul aria-label="Calendars" className="flex min-w-0 flex-wrap gap-[8px]" data-testid="calendar-sources">
      {sources.map((s: CalendarSource) => {
        const load: SourceLoad | undefined = loads.get(s.id);
        const shown: boolean = on.has(s.id);
        return (
          <li key={s.id} className="min-w-0 max-w-full">
            <button type="button" aria-pressed={shown} onClick={(): void => onToggle(s.id)} data-testid={`calendar-source-${s.id}`} data-tint={s.tint}
              className={cn('flex min-h-[44px] max-w-full items-center gap-[8px] rounded-full border-2 bg-background px-[12px] text-sm font-medium text-foreground shadow-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                shown ? TINT_RING[s.tint] : 'border-dashed border-control-border text-muted-foreground')}>
              <span className={cn('h-[12px] w-[12px] shrink-0 rounded-full', shown ? TINT_DOT[s.tint] : 'bg-muted-foreground/40')} aria-hidden="true" />
              <span className="min-w-0 truncate">{s.label}</span>
              {load?.kind === 'failed' && <span className="min-w-0 truncate text-xs font-normal text-muted-foreground" data-testid="calendar-source-unread">({load.reason})</span>}
              <span className="sr-only">{shown ? ', shown' : ', hidden'}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
