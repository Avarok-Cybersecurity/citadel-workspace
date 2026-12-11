/**
 * What one event is, opened from its chip, in the popover beside it (EventPopover.tsx): its title
 * and time, then its video calls, place, people and description (EventFactsList.tsx), with every
 * fact in words (chip-label.ts). A booking its reader hosts or booked can be cancelled from here; an
 * event they may change (event-edit.ts) edited or cancelled.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { Clock, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { chipWords, type ChipWords } from '@/lib/calendar/chip-label';
import type { EventFacts } from '@/lib/calendar/event-facts';
import { formatTimeIn } from '@/lib/calendar/format';
import type { Chip, ChipSpan } from '@/lib/calendar/placement';
import { CancelBooking } from './CancelBooking';
import { EventFactsList } from './EventFactsList';

export interface EventDetailsProps {
  chip: Chip;
  facts: EventFacts;
  displayZone: string;
  nodeName: (id: string) => string;
  onClose: () => void;
  /** Null unless the reader hosts or booked this booking and it is not cancelled. */
  onCancelBooking: ((reason: string | null) => Promise<string | null>) | null;
  /** Null unless the reader booked this booking and can reach its host to move it. */
  onReschedule: (() => void) | null;
  /** Both null unless the reader may change this event (`changeableBy`). */
  onEdit: (() => void) | null;
  onCancelEvent: ((reason: string | null) => Promise<string | null>) | null;
}

export function EventDetails({ chip, facts, displayZone, nodeName, onClose, onCancelBooking, onReschedule, onEdit, onCancelEvent }: EventDetailsProps): JSX.Element {
  const heading: RefObject<HTMLHeadingElement> = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [chip.id]);
  const words: ChipWords = chipWords(chip, displayZone, nodeName);
  const span: ChipSpan = chip.span;
  const when: string = span.kind === 'all_day' ? 'All day' : `${words.time} to ${formatTimeIn(span.endMs, displayZone)} ${words.clock ?? ''}`;
  const acts: boolean = onReschedule !== null || onEdit !== null;
  const cancels: boolean = onCancelBooking !== null || onCancelEvent !== null;
  return (
    <section aria-label="Event details" data-testid="calendar-event-details" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 ref={heading} tabIndex={-1} className={`break-words text-base font-semibold leading-snug text-foreground outline-none ${chip.cancelled ? 'line-through' : ''}`}>{words.title}</h3>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{when}</span>
          </p>
          {words.scheduledIn !== null && <p className="text-sm text-muted-foreground" data-testid="calendar-scheduled-in">{words.scheduledIn}</p>}
          {words.from !== null && <p className="text-sm text-muted-foreground">{words.from}</p>}
          {words.cancelled && <p className="text-sm font-medium text-foreground">Cancelled</p>}
        </div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-2 h-[44px] w-[44px] shrink-0 rounded-full" aria-label="Close event details" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <EventFactsList facts={facts} />
      {acts && (
        <div className="flex flex-wrap gap-2 border-t border-border/60 pt-3">
          {onReschedule !== null && <Button type="button" variant="outline" className="h-[44px] rounded-xl" onClick={onReschedule}>Reschedule</Button>}
          {onEdit !== null && <Button type="button" variant="outline" className="h-[44px] rounded-xl" onClick={onEdit}>Edit event</Button>}
        </div>
      )}
      {/* Apart from the row above: cancelling ends it for everyone, and asks first (CancelBooking.tsx). */}
      {cancels && (
        <div className={`flex flex-col gap-1 ${acts ? '' : 'border-t border-border/60 pt-3'}`}>
          {onCancelBooking !== null && <CancelBooking key={chip.id} noun="booking" onCancel={onCancelBooking} />}
          {onCancelEvent !== null && <CancelBooking key={`${chip.id}-event`} noun="event" onCancel={onCancelEvent} />}
        </div>
      )}
    </section>
  );
}
