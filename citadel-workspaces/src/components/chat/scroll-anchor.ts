/**
 * Keeping what the reader is looking at still while content above it changes size.
 *
 * A picture that resolves above the reader grows the list, and without this the message they
 * were reading slides down by the picture's height. Chromium anchors scrolling itself; WebKit
 * does not, so the shell records the first message in view, with its offset from the top of the
 * viewport, and puts it back at that offset after a resize. Where the browser already did so the
 * offset is unchanged and nothing moves.
 *
 * Also where the chat opens at its first unread message: `place` puts that element just below
 * the top, with a little of what came before it showing.
 *
 * Every position the shell sets goes through `jump`, so the scroll event that echoes it can be
 * told from the reader's own. That echo is dispatched a frame later, and in WebKit a picture can
 * resolve in between: read as the reader's, it judged a chat that had just opened at the bottom
 * "scrolled up" (the list had grown under it) and recorded the picture's push as the place to
 * keep.
 */
import { MESSAGE_ANCHOR_ATTRIBUTE } from '@/components/chat/shared/jump-to-message';

/** How much stays in view above the first unread message, in px: the "New messages" divider and a little of what came before. */
export const OPENING_CONTEXT_PX: number = 72;

interface Anchor {
  readonly id: string;
  readonly offset: number;
}

export interface ScrollAnchor {
  /** Remember the first message in view. */
  record(): void;
  /** Move the remembered message back to where it was; a no-op when it did not move. */
  restore(): void;
  /** Set the scroll position, remembering it as ours. */
  jump(top: number): void;
  /** Put `element` OPENING_CONTEXT_PX below the viewport's top (as near as the content allows). */
  place(element: Element): void;
  /** The viewport is where the last jump left it: a scroll event now is that jump's echo. */
  isEcho(): boolean;
  /**
   * Bring a position past the end back to the end. A browser does this itself when a scroller
   * grows; Safari on iOS does not when the growth is the keyboard closing, and the list is then
   * drawn blank below its last message until the reader drags it.
   */
  settle(): void;
}

const offsetIn = (viewport: HTMLElement, element: Element): number =>
  element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;

/** Found by comparing attributes, never by building a selector from a peer's id (jump-to-message). */
export function messageElement(viewport: HTMLElement, id: string): Element | undefined {
  return Array.from(viewport.querySelectorAll(`[${MESSAGE_ANCHOR_ATTRIBUTE}]`))
    .find((e: Element): boolean => e.getAttribute(MESSAGE_ANCHOR_ATTRIBUTE) === id);
}

export function scrollAnchor(viewport: HTMLElement): ScrollAnchor {
  let anchor: Anchor | null = null;
  let jumpedTo: number | null = null;
  const end = (): number => Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const jump = (top: number): void => {
    viewport.scrollTop = top;
    jumpedTo = viewport.scrollTop; // as the browser clamped it
  };
  return {
    jump,
    place: (element: Element): void => jump(viewport.scrollTop + offsetIn(viewport, element) - OPENING_CONTEXT_PX),
    isEcho: (): boolean => jumpedTo !== null && viewport.scrollTop === jumpedTo,
    settle: (): void => {
      if (viewport.scrollTop > end()) jump(end());
    },
    record: (): void => {
      const top: number = viewport.getBoundingClientRect().top;
      const first: Element | undefined = Array.from(viewport.querySelectorAll(`[${MESSAGE_ANCHOR_ATTRIBUTE}]`))
        .find((e: Element): boolean => e.getBoundingClientRect().bottom > top);
      const id: string | null = first?.getAttribute(MESSAGE_ANCHOR_ATTRIBUTE) ?? null;
      anchor = first === undefined || id === null ? null : { id, offset: offsetIn(viewport, first) };
    },
    restore: (): void => {
      if (anchor === null) return;
      const element: Element | undefined = messageElement(viewport, anchor.id);
      if (element === undefined) return;
      const drift: number = offsetIn(viewport, element) - anchor.offset;
      if (Math.abs(drift) >= 1) jump(viewport.scrollTop + drift);
    },
  };
}
