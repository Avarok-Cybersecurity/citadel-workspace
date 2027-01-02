/**
 * When a suspended app's card is open: while the pointer is over the box or its card, while the
 * keyboard is in either, and after a tap until something else is pressed. Escape closes it and
 * leaves the keyboard on the box.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { useDeskPorts, type ClockPort } from '../../../desk-ports';

/** A pointer that crosses the gap to the card, or passes by, is given this long. */
const LINGER_MS: number = 160;

export interface CardHand {
  readonly open: boolean;
  readonly show: (open: boolean) => void;
  /** Whether the box was last pressed by a finger, which has no other way to see the card. */
  readonly byTouch: () => boolean;
  readonly onPress: (event: PointerEvent) => void;
  /** The keyboard goes back to the box, where it is still there. */
  readonly back: () => void;
  readonly around: {
    readonly ref: RefObject<HTMLDivElement>;
    readonly onPointerEnter: (event: PointerEvent) => void;
    readonly onPointerLeave: (event: PointerEvent) => void;
    readonly onFocus: (event: FocusEvent) => void;
    readonly onBlur: (event: FocusEvent) => void;
    readonly onKeyDown: (event: KeyboardEvent) => void;
  };
}

export function useCard(touch: boolean): CardHand {
  const clock: ClockPort = useDeskPorts().clock;
  const [open, setOpen] = useState<boolean>(false);
  const ref: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const finger: MutableRefObject<boolean> = useRef<boolean>(touch);
  const waiting: MutableRefObject<() => void> = useRef<() => void>((): void => undefined);
  const show: (to: boolean) => void = useCallback((to: boolean): void => { waiting.current(); setOpen(to); }, []);
  useEffect((): (() => void) => (): void => waiting.current(), []);
  useEffect((): (() => void) | undefined => {
    if (!open) return undefined;
    const outside = (event: Event): void => { if (event.target instanceof Node && ref.current?.contains(event.target) !== true) show(false); };
    document.addEventListener('pointerdown', outside, true);
    return (): void => document.removeEventListener('pointerdown', outside, true);
  }, [open, show]);
  return useMemo((): CardHand => {
    const later = (to: boolean): void => { waiting.current(); waiting.current = clock.after(LINGER_MS, (): void => { if (to || ref.current?.contains(document.activeElement) !== true) setOpen(to); }); };
    const box = (): HTMLElement | null => ref.current?.querySelector<HTMLElement>('.desk-zz-box') ?? null;
    return {
      open, show,
      byTouch: (): boolean => finger.current,
      onPress: (event: PointerEvent): void => { finger.current = event.pointerType === 'touch'; },
      back: (): void => box()?.focus({ preventScroll: true }),
      around: {
        ref,
        onPointerEnter: (event: PointerEvent): void => { if (event.pointerType === 'mouse') later(true); },
        onPointerLeave: (event: PointerEvent): void => { if (event.pointerType === 'mouse') later(false); },
        onFocus: (event: FocusEvent): void => { if (event.target.matches(':focus-visible')) { finger.current = false; show(true); } },
        onBlur: (event: FocusEvent): void => { if (event.relatedTarget instanceof Node && ref.current?.contains(event.relatedTarget) !== true) show(false); },
        onKeyDown: (event: KeyboardEvent): void => {
          if (event.key !== 'Escape' || !open) return;
          event.preventDefault();
          event.stopPropagation();
          box()?.focus({ preventScroll: true });
          show(false);
        },
      },
    };
  }, [open, show, clock]);
}
