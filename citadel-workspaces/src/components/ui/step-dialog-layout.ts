/**
 * The layout of the first screen's step dialogs (create an account: workspace, security, profile;
 * and initialize workspace): one place, so all four fit the same way.
 *
 * Each sized its body as `max-h-[calc(100dvh-16rem)]`, a guess at its own header and footer. The
 * profile step's header (mark, steps, title) and footer outgrew it, so at every height the card ran
 * past the viewport: "Join" sat partly below the fold on a 1440x900 screen and on a phone, and the
 * pill fixed at the top (`--page-top-room`) covered the card's mark (found live, 2026-12-25 audit).
 *
 * Now the card is a column no taller than the room the page leaves, under the pill: its header and
 * footer keep their size and the body between them scrolls, so the actions are always on screen.
 */

/** The backdrop: centres the card in the room below whatever is fixed at the top of the page. */
export const STEP_DIALOG_OVERLAY: string =
  'fixed inset-0 z-50 flex items-center justify-center px-4 pb-4 pt-[calc(var(--page-top-room,0px)+1rem)] bg-black/60 backdrop-blur-sm';

/** The card: a column no taller than that room. */
export const STEP_DIALOG_CARD: string = 'flex max-h-[calc(100dvh-var(--page-top-room,0px)-2rem)] flex-col';

/** A form inside the card holding body and footer: takes the card's remaining height. */
export const STEP_DIALOG_FORM: string = 'flex min-h-0 flex-1 flex-col';

/** The body: whatever the header and footer leave, scrolling inside. */
export const STEP_DIALOG_BODY: string = 'min-h-0 flex-1 overflow-y-auto';
