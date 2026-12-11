/**
 * Gives focus back to what opened a dialog, when the dialog closes.
 *
 * Radix does this for a dialog opened by its own Trigger. Nearly every one here is opened by state, so
 * focus fell to <body> and a keyboard or screen-reader user started over at the top of the page. Used by
 * ui/dialog, ui/sheet and ui/alert-dialog, so no caller has to remember it; a caller's own
 * onCloseAutoFocus that prevents the default still decides.
 */
import { useRef, useState } from 'react';

/** What to give focus back to: the element, or for a menu's item (gone by then) the menu's button. */
function openerOf(focused: Element | null): HTMLElement | null {
  let at: Element | null = focused;
  for (let menu: Element | null = at?.closest('[role="menu"]') ?? null; menu !== null; menu = at?.closest('[role="menu"]') ?? null) {
    // Radix names each menu by its trigger; a submenu's is an item of the menu above it.
    const triggerId: string | null = menu.getAttribute('aria-labelledby');
    at = triggerId === null ? null : document.getElementById(triggerId);
  }
  return at instanceof HTMLElement && at !== document.body ? at : null;
}

/** Drawn first inside the dialog: it mounts as the dialog opens, before any field in it takes focus. */
function NoteOpener({ into }: { into: React.MutableRefObject<HTMLElement | null> }): null {
  const [opener] = useState<HTMLElement | null>((): HTMLElement | null => openerOf(document.activeElement));
  into.current = opener;
  return null;
}

interface ReturnFocus {
  noteOpener: JSX.Element;
  onCloseAutoFocus: (event: Event) => void;
}

export function useReturnFocus(callers: ((event: Event) => void) | undefined): ReturnFocus {
  const opener: React.MutableRefObject<HTMLElement | null> = useRef<HTMLElement | null>(null);
  return {
    noteOpener: <NoteOpener into={opener} />,
    onCloseAutoFocus: (event: Event): void => {
      callers?.(event);
      // Focus that has already gone somewhere on purpose stays there.
      const isLost: boolean = document.activeElement === null || document.activeElement === document.body;
      if (event.defaultPrevented || !isLost || opener.current?.isConnected !== true) return;
      event.preventDefault();
      opener.current.focus({ preventScroll: true });
    },
  };
}
