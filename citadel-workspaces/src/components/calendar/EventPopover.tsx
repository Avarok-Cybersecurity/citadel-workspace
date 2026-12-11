/**
 * An event's details in a small popover at the chip that opened it, by click, tap or Enter: beside
 * it on a wider screen where the side has room for the whole popover, otherwise below it (above
 * where below has no room), never wider than the screen, scrolling within itself when taller. An
 * Agenda row spans the page, so it opens below the row: put beside, it was pushed off the screen. Escape or a click outside closes it, and focus goes
 * back to the chip. Loaded only when an event is first opened (CalendarHome.tsx).
 */
import { useMemo, type ReactNode, type RefObject } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useMinWidth } from '@/hooks/use-min-width';

/** Narrower than this a chip is most of a column wide, so its popover opens below it, not beside. */
const BESIDE_MIN_PX: number = 640;
/** The popover's width (`w-[min(360px,…)]` below), its gap from the chip, and the margin it keeps from the screen's edge. */
const WIDTH_PX: number = 360;
const GAP_PX: number = 8;
const EDGE_PX: number = 12;

type Side = 'right' | 'left' | 'bottom';

/** Beside the chip only where that side holds the whole popover; below it otherwise. */
export function sideFor(anchor: { left: number; right: number }, viewportWidth: number, wide: boolean): Side {
  const needs: number = WIDTH_PX + GAP_PX + EDGE_PX;
  if (!wide) return 'bottom';
  if (viewportWidth - anchor.right >= needs) return 'right';
  if (anchor.left >= needs) return 'left';
  return 'bottom';
}

export interface EventPopoverProps {
  /** The chip it describes: what it sits beside and gives focus back to. */
  readonly anchor: HTMLElement;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export default function EventPopover({ anchor, onClose, children }: EventPopoverProps): JSX.Element {
  const ref: RefObject<HTMLElement> = useMemo(() => ({ current: anchor }), [anchor]);
  const wide: boolean = useMinWidth(BESIDE_MIN_PX);
  const side: Side = useMemo(() => sideFor(anchor.getBoundingClientRect(), window.innerWidth, wide), [anchor, wide]);
  return (
    <PopoverPrimitive.Root open onOpenChange={(open: boolean): void => { if (!open) onClose(); }}>
      <PopoverPrimitive.Anchor virtualRef={ref} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={side} align="start" sideOffset={GAP_PX} collisionPadding={EDGE_PX}
          // EventDetails puts focus on its title, so a screen reader starts with what the event is.
          onOpenAutoFocus={(e: Event): void => e.preventDefault()}
          onCloseAutoFocus={(e: Event): void => { e.preventDefault(); if (anchor.isConnected) anchor.focus(); }}
          data-testid="calendar-event-popover"
          data-surface="float"
          className="z-overlay max-h-[min(var(--radix-popover-content-available-height),560px)] w-[min(360px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-border/70 bg-popover p-4 text-popover-foreground shadow-xl outline-none motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=open]:duration-150"
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
