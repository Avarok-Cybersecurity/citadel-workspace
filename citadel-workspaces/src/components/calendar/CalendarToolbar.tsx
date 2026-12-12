/**
 * The Calendar's header (design §3.9): Today, previous and next, what is on screen, what is being
 * shown, the four views and New. Each control is a labelled button of at least 44px; on a phone the
 * groups wrap to rows of their own rather than shrink. New opens a menu: a new event first, then
 * what the guide helps with, which stood as five squares above the calendar and still does while
 * the calendar holds nothing (guide-row.ts).
 */
import type { ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Compass, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { GuideTask } from '@/lib/calendar/guide/guide-flow';
import { CalendarPlus } from './calendar-icons';
import { TILES } from './guide/GuideRow';
import { cn } from '@/lib/utils';
import type { CalendarView } from '@/lib/calendar/store';

const VIEWS: { view: CalendarView; label: string }[] = [
  { view: 'month', label: 'Month' },
  { view: 'week', label: 'Week' },
  { view: 'day', label: 'Day' },
  { view: 'agenda', label: 'Agenda' },
];

const STEP: Record<CalendarView, string> = { month: 'month', week: 'week', day: 'day', agenda: 'month' };

interface CalendarToolbarProps {
  view: CalendarView;
  /** What is on screen: "October 2026", "Week of Mon 5 Oct". */
  heading: string;
  /** The node and its zone: "Platform · EST". */
  context: string;
  onToday: () => void;
  onStep: (direction: 1 | -1) => void;
  onView: (view: CalendarView) => void;
  /** Null while no event can be made here: the menu then offers the guide alone, with no "New event" that does nothing. */
  onNew: (() => void) | null;
  /** Starts one of the guide's tasks. */
  onGuide: (task: GuideTask) => void;
  /** The switch between this place's events and everything (ShowingBar.tsx). */
  showing: ReactNode;
  /** A day opened from a grid: "Back to December 2026" and what returns there. Null otherwise. */
  back: { label: string; go: () => void } | null;
}

const TARGET: string = 'h-[44px] min-w-[44px]';
const ROW: string = 'min-h-[44px] cursor-pointer gap-3';

function NewMenu({ onNew, onGuide }: Pick<CalendarToolbarProps, 'onNew' | 'onGuide'>): JSX.Element {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button className={TARGET} variant={onNew === null ? 'outline' : 'default'} data-testid="calendar-new">
          {onNew === null ? <Compass className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
          {/* On a phone the word is announced, not drawn: the button then shares the views' row instead of taking one. */}
          <span className="max-sm:sr-only">{onNew === null ? 'Guide' : 'New'}</span>
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[240px] max-w-[calc(100vw-16px)]" data-testid="calendar-new-menu">
        {onNew !== null && (
          <>
            <DropdownMenuItem className={ROW} onSelect={onNew} data-testid="calendar-new-event">
              <CalendarPlus className="h-4 w-4 shrink-0 text-primary-accent" aria-hidden="true" />New event
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Step by step</DropdownMenuLabel>
        {TILES.map(({ task, label, icon: Icon }) => (
          <DropdownMenuItem key={task} className={ROW} onSelect={(): void => onGuide(task)} data-testid={`calendar-guide-tile-${task}`}>
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CalendarToolbar({ view, heading, context, onToday, onStep, onView, onNew, onGuide, showing, back }: CalendarToolbarProps): JSX.Element {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2" data-testid="calendar-toolbar">
      {back !== null && (
        <div className="basis-full">
          <Button variant="ghost" className={cn(TARGET, '-ml-2 gap-1.5 px-2')} onClick={back.go} data-testid="calendar-back">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{back.label}</span>
          </Button>
        </div>
      )}
      {/* A basis, not flex-1: with a zero basis the row stayed on the views' line and shrank under them. */}
      <div className="flex min-w-0 grow basis-[280px] items-center gap-1">
        <Button variant="outline" className={TARGET} onClick={onToday}>Today</Button>
        <Button variant="ghost" size="icon" className={TARGET} aria-label={`Previous ${STEP[view]}`} onClick={(): void => onStep(-1)}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="icon" className={TARGET} aria-label={`Next ${STEP[view]}`} onClick={(): void => onStep(1)}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-lg font-semibold tracking-tight" aria-live="polite" data-testid="calendar-heading">{heading}</h2>
          <span className="truncate text-xs text-muted-foreground">{context}</span>
        </div>
      </div>
      {/* Wraps too, where what is shown, the views and New together are wider than the row. */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {showing}
        <div role="group" aria-label="View" className="flex overflow-hidden rounded-lg border border-border bg-muted/40 p-0.5">
          {VIEWS.map(({ view: v, label }) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === view}
              onClick={(): void => onView(v)}
              className={cn(
                'h-[44px] min-w-[44px] rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                v === view ? 'bg-primary text-primary-foreground shadow-sm' : 'hover:bg-background hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <NewMenu onNew={onNew} onGuide={onGuide} />
      </div>
    </div>
  );
}
