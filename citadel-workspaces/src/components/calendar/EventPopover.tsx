/**
 * An event's details in a small popover beside the chip that opened it, by click, tap or Enter: to
 * its side on a wider screen, below it on a phone, flipping where there is no room, never wider than the
 * screen, scrolling within itself when taller. Escape or a click outside closes it, and focus goes
 * back to the chip. Loaded only when an event is first opened (CalendarHome.tsx).
 */
import { useMemo, type ReactNode, type RefObject } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useMinWidth } from '@/hooks/use-min-width';

/** Narrower than this a chip is most of a column wide, so its popover opens below it, not beside. */
const BESIDE_MIN_PX: number = 640;

export interface EventPopoverProps {
  /** The chip it describes: what it sits beside and gives focus back to. */
  readonly anchor: HTMLElement;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export default function EventPopover({ anchor, onClose, children }: EventPopoverProps): JSX.Element {
  const ref: RefObject<HTMLElement> = useMemo(() => ({ current: anchor }), [anchor]);
  const beside: boolean = useMinWidth(BESIDE_MIN_PX);
  return (
    <PopoverPrimitive.Root open onOpenChange={(open: boolean): void => { if (!open) onClose(); }}>
      <PopoverPrimitive.Anchor virtualRef={ref} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={beside ? 'right' : 'bottom'} align={beside ? 'start' : 'center'} sideOffset={8} collisionPadding={12}
          // EventDetails puts focus on its title, so a screen reader starts with what the event is.
          onOpenAutoFocus={(e: Event): void => e.preventDefault()}
          onCloseAutoFocus={(e: Event): void => { e.preventDefault(); if (anchor.isConnected) anchor.focus(); }}
          data-testid="calendar-event-popover"
          className="z-overlay max-h-[min(var(--radix-popover-content-available-height),560px)] w-[min(360px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-border/70 bg-popover p-4 text-popover-foreground shadow-xl outline-none motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=open]:duration-150"
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
