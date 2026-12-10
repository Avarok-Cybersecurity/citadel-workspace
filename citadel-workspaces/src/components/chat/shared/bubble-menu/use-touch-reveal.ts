/**
 * On a touchscreen a message's "Message actions" ⋮ is not drawn until the message is used.
 *
 * A ⋮ beside every bubble cost each message a column of its width and drew a stack of dots down
 * the screen (owner, iPhone, 2026-12). So, as phone messengers do: a long press opens the menu
 * (use-long-press), a tap on the message shows its ⋮ so the actions can be found without knowing
 * the gesture, a second tap hides it, and it shows while the menu is open however that was opened.
 *
 * Only a coarse pointer hides it: with a mouse it is revealed on hover (reveal-on-hover), as before.
 */
import { useCallback, useState, type MouseEvent } from 'react';

/** Hidden, out of the layout, on a coarse pointer only. */
export const TOUCH_HIDDEN: string = '[@media(pointer:coarse)]:hidden';

/** A tap on these does their own thing (a link, a reaction chip, Retry, the ⋮ itself), not reveal. */
const OWN_ACTION: string = 'button, a, input, textarea, select, [role="button"]';

export interface TouchReveal {
  /** For the ⋮'s wrapper: TOUCH_HIDDEN until the message is tapped or its menu is open. */
  readonly hiddenClass: string;
  /** The menu's onOpenChange. Closing it hides the ⋮ again. */
  readonly onOpenChange: (open: boolean) => void;
  /** The message's onClick: a tap shows the ⋮, the next hides it. */
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
}

export function useTouchReveal(): TouchReveal {
  const [open, setOpen] = useState<boolean>(false);
  const [tapped, setTapped] = useState<boolean>(false);
  const onOpenChange: TouchReveal['onOpenChange'] = useCallback((next: boolean): void => {
    setOpen(next);
    if (!next) setTapped(false);
  }, []);
  const onClick: TouchReveal['onClick'] = useCallback((event: MouseEvent<HTMLElement>): void => {
    if (event.target instanceof Element && event.target.closest(OWN_ACTION) !== null) return;
    setTapped((shown: boolean): boolean => !shown);
  }, []);
  return { hiddenClass: open || tapped ? '' : TOUCH_HIDDEN, onOpenChange, onClick };
}
