/**
 * One event on a calendar, in its source's colour (tints.ts): a soft wash with a solid edge, lifted
 * a little on hover where motion is welcome. In a month's cell the name comes first and alone: with
 * the time before it, names were cut to a letter or two ("R…"). The time is on hover there, in every
 * other view, and always in the chip's accessible name. Inherited and up-pulled events carry a dashed edge and
 * a "From <node>" caption; a cancelled event is struck through and says so; a busy
 * time reads "Busy". Colour is never the only signal (design §3.9).
 */
import { cn } from '@/lib/utils';
import { chipLabel, chipWords, type ChipWords } from '@/lib/calendar/chip-label';
import type { Chip } from '@/lib/calendar/placement';
import type { Tint } from '@/lib/calendar/sources/calendar-sources';
import { TINT_CHIP } from './tints';
import type { OpenChip } from '@/lib/calendar/grid-actions';

/** `short`: a timed event under an hour in Week or Day, whose box holds one line (WeekView.tsx). */
export type ChipDensity = 'cell' | 'column' | 'short' | 'row';

interface EventChipProps {
  chip: Chip;
  displayZone: string;
  nodeName: (id: string) => string;
  density: ChipDensity;
  /** The colour of the calendar it comes from. */
  tint: Tint;
  /** Inside a grid the grid is the tab stop, so its chips are reached through the day instead. */
  inGrid: boolean;
  onOpen: OpenChip;
  className?: string;
  style?: React.CSSProperties;
}

const EDGE: Record<Chip['origin'], string> = {
  own: 'border-solid',
  inherited: 'border-dashed',
  up_pulled: 'border-dashed',
};

function Words({ words, density }: { words: ChipWords; density: ChipDensity }): JSX.Element {
  const short: boolean = density === 'short';
  const title: JSX.Element = <span className={cn('truncate font-medium', words.cancelled && 'line-through', short && 'min-w-0 [@media(hover:hover)]:group-hover/chip:whitespace-normal [@media(hover:hover)]:group-hover/chip:break-words')} data-testid="calendar-chip-title">{words.title}</span>;
  if (short) {
    // Time and name on one line, the name cut with an ellipsis; where a pointer can hover, hovering
    // opens the box downward and the whole name wraps into it (class names written out whole, so
    // Tailwind sees them). Where it was made and whether it is cancelled are in its popover, a tap away.
    return (
      <span className="flex min-w-0 items-center gap-1 [@media(hover:hover)]:group-hover/chip:items-start">
        <span className="shrink-0 tabular-nums text-muted-foreground">{words.time}</span>
        {title}
      </span>
    );
  }
  // A month's cell (and the week's all-day strip): the name has the room; its time is the chip's title.
  if (density === 'cell') {
    return (
      <span className="flex min-w-0 items-center gap-1">
        {title}
        {words.cancelled && <span className="shrink-0 text-destructive-emphasis">Cancelled</span>}
      </span>
    );
  }
  return (
    <>
      {/*
        The member's own time only; the zone an event was made in is in its details. The time keeps
        its own width beside a title that truncates (a fixed width let a longer time run under the
        title); on a row it is at least wide enough that most rows' titles line up.
      */}
      <span className={cn('flex items-center gap-1', density === 'column' ? 'min-w-0' : 'shrink-0', density === 'row' && 'min-w-[104px] whitespace-nowrap')} data-testid="calendar-chip-time">
        <span className="shrink-0 tabular-nums text-muted-foreground">{words.time}</span>
        {density === 'row' && words.clock !== null && <span className="shrink-0 text-xs text-muted-foreground">{words.clock}</span>}
      </span>
      <span className={cn('flex min-w-0 gap-1', density === 'column' ? 'flex-col' : 'items-center')}>
        {title}
        {words.cancelled && <span className="shrink-0 text-destructive-emphasis">Cancelled</span>}
        {words.from !== null && <span className="truncate text-muted-foreground">{words.from}</span>}
      </span>
    </>
  );
}

export function EventChip({ chip, displayZone, nodeName, density, tint, inGrid, onOpen, className, style }: EventChipProps): JSX.Element {
  const words: ChipWords = chipWords(chip, displayZone, nodeName);
  return (
    <button
      type="button"
      tabIndex={inGrid ? -1 : 0}
      aria-label={chipLabel(chip, displayZone, nodeName)}
      title={density === 'cell' ? `${words.time} ${words.title}` : undefined}
      data-testid="calendar-event-chip"
      data-origin={chip.origin}
      data-tint={tint}
      onClick={(e: React.MouseEvent<HTMLButtonElement>): void => {
        e.stopPropagation();
        onOpen(chip, e.currentTarget);
      }}
      style={style}
      className={cn(
        'flex w-full min-w-0 overflow-hidden rounded-md border-l-4 text-left text-xs text-foreground shadow-sm',
        'transition-[filter,transform,box-shadow] duration-150 motion-safe:hover:-translate-y-px motion-safe:hover:shadow hover:brightness-[0.97] dark:hover:brightness-110',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        density === 'cell' && 'items-center gap-1 px-1 py-0.5',
        density === 'column' && 'flex-col items-stretch px-1.5 py-1',
        density === 'short' && cn('group/chip items-start px-1.5 py-0.5', '[@media(hover:hover)]:hover:z-30 [@media(hover:hover)]:hover:min-h-[64px] [@media(hover:hover)]:hover:shadow-md motion-safe:transition-[min-height,box-shadow,filter] motion-safe:duration-200 motion-safe:ease-out'),
        density === 'row' && 'min-h-[44px] items-center gap-3 px-3 py-2 text-sm',
        TINT_CHIP[tint],
        EDGE[chip.origin],
        className,
      )}
    >
      <Words words={words} density={density} />
    </button>
  );
}
