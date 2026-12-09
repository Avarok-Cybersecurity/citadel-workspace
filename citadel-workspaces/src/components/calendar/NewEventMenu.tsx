/**
 * "New event here" on the calendar's grid: right-click a time in Week or Day, or a day in Month,
 * and the menu offers an event starting at the slot under the pointer (slot-at-point.ts) or on that
 * day. A long press opens the same menu on touch. The keyboard's way is the grid's own `n` (or the
 * toolbar's New), so nothing here is pointer-only.
 */
import { useState, type ReactElement } from 'react';
import { CalendarPlus } from './calendar-icons';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { formatMinute } from '@/lib/calendar/format';
import type { CivilDate } from '@/lib/calendar/generated/CivilDate';
import type { CreateAt } from '@/lib/calendar/grid-actions';
import { slotAt } from '@/lib/calendar/slot-at-point';

interface NewEventMenuProps {
  readonly date: CivilDate;
  /** Whether the element is a day's 24 hours top to bottom, so a point on it is a time. */
  readonly timed: boolean;
  /** Null where no event can be made: the grid keeps the browser's own menu. */
  readonly onCreate: CreateAt | null;
  readonly children: ReactElement;
}

export function NewEventMenu({ date, timed, onCreate, children }: NewEventMenuProps): ReactElement {
  const [slot, setSlot] = useState<number | null>(null);
  if (onCreate === null) return children;
  const at = (e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>): void => {
    if (!timed) return;
    const box: DOMRect = e.currentTarget.getBoundingClientRect();
    setSlot(slotAt(e.clientY - box.top, box.height));
  };
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild onPointerDown={at} onContextMenu={at}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-[200px] rounded-xl p-1" data-testid="calendar-new-event-menu">
        <ContextMenuItem className="min-h-[44px] gap-2 rounded-lg px-3 text-sm" onSelect={(): void => onCreate(date, timed ? slot : null)} data-testid="calendar-new-event-here">
          <CalendarPlus className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>New event here{timed && slot !== null ? `, ${formatMinute(slot)}` : ''}</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
