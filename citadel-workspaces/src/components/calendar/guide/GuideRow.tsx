/**
 * "What would you like to do?": the Calendar's guide, above the calendar, which always stays in
 * view below it. Five large squares, one per thing most people come to do; choosing one turns the
 * row into a slide show (GuideSlides.tsx) that asks one plain question per page until it is done.
 * The row folds away to one line and stays folded on this device (guide-prefs.ts).
 */
import type { ComponentType } from 'react';
import { ChevronDown, ChevronUp, Layers, Users } from 'lucide-react';
import { CalendarPlus, CalendarRange, FileDown } from '../calendar-icons';
import { Button } from '@/components/ui/button';
import type { GuideTask } from '@/lib/calendar/guide/guide-flow';

interface Tile {
  readonly task: GuideTask;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
}

export const TILES: readonly Tile[] = [
  { task: 'add', label: 'Add an event', icon: CalendarPlus },
  { task: 'find', label: 'Find a time with people', icon: Users },
  { task: 'week', label: 'See my week', icon: CalendarRange },
  { task: 'import', label: 'Import or subscribe', icon: FileDown },
  { task: 'which', label: 'Change which calendar I’m looking at', icon: Layers },
];

export interface GuideRowProps {
  readonly minimised: boolean;
  readonly onMinimise: (minimised: boolean) => void;
  readonly onStart: (task: GuideTask) => void;
  /** What the last finished task did, said once; null for nothing. */
  readonly said: string | null;
}

export function GuideRow({ minimised, onMinimise, onStart, said }: GuideRowProps): JSX.Element {
  const toggle: JSX.Element = (
    <Button variant="ghost" className="h-[44px] min-w-[44px] gap-[6px] rounded-xl px-[12px]" aria-expanded={!minimised} aria-controls="calendar-guide-tiles"
      onClick={(): void => onMinimise(!minimised)} data-testid="calendar-guide-minimise">
      {minimised ? <ChevronDown className="h-[18px] w-[18px]" aria-hidden="true" /> : <ChevronUp className="h-[18px] w-[18px]" aria-hidden="true" />}
      <span>{minimised ? 'Show' : 'Hide'}</span>
    </Button>
  );
  return (
    <section aria-labelledby="calendar-guide-heading" data-testid="calendar-guide" data-minimised={minimised}
      className="flex min-w-0 flex-col gap-[12px] rounded-2xl border border-border bg-gradient-to-br from-primary/10 via-card to-card p-[14px] shadow-sm dark:from-primary/15">
      <div className="flex min-w-0 items-center justify-between gap-[8px]">
        <h2 id="calendar-guide-heading" className="text-lg font-semibold tracking-tight text-foreground">What would you like to do?</h2>
        {toggle}
      </div>
      {said !== null && <p role="status" className="text-base text-foreground" data-testid="calendar-guide-done">{said}</p>}
      {!minimised && (
        <ul id="calendar-guide-tiles" className="grid grid-cols-2 gap-[10px] sm:grid-cols-3 lg:grid-cols-5" data-testid="calendar-guide-tiles">
          {TILES.map(({ task, label, icon: Icon }: Tile) => (
            <li key={task} className="min-w-0">
              <button type="button" onClick={(): void => onStart(task)} data-testid={`calendar-guide-tile-${task}`}
                className="flex min-h-[120px] w-full flex-col items-center justify-center gap-[10px] rounded-2xl border-2 border-control-border bg-background p-[10px] text-center shadow-sm transition-[border-color,box-shadow,transform] duration-200 hover:border-primary hover:shadow-md motion-safe:hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                <span className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Icon className="h-[24px] w-[24px]" aria-hidden="true" />
                </span>
                <span className="text-sm font-medium leading-tight text-foreground">{label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
