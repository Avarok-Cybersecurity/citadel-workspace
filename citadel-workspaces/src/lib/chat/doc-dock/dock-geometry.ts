/**
 * Where a chat's conversation sits while a document is open in it: beside the document, docked on
 * the right, when the chat is wide enough for both; otherwise the two take turns in tabs, as they
 * always did.
 *
 * The breakpoint is the chat's own width, not the window's, because the app's sidebar may be open,
 * folded or a sheet. 800px is what a 1024px window leaves beside the sidebar at its shipped 16rem
 * (224px at this app's 14px root): a 480px document column, enough for the ribbon's first groups
 * and a page at a readable zoom, and a 320px conversation, the narrowest a bubble and the composer's
 * row of controls fit. Below that, a docked conversation would squeeze one of them past use.
 */

/** The narrowest the document column becomes while the conversation is docked beside it. */
export const DOC_MIN_PX: number = 480;
/** The narrowest docked conversation: a bubble and the composer's controls still fit. */
export const DOCK_MIN_PX: number = 320;
/** Past this a docked conversation only spreads its lines; the rest of the width is the document's. */
export const DOCK_MAX_PX: number = 420;
/** The docked conversation's share of the chat between those bounds. */
const DOCK_SHARE: number = 0.28;

function measured(width: number, what: string): number {
  if (!Number.isFinite(width) || width < 0) throw new Error(`${what} is not a width: ${width}`);
  return width;
}

/** Whether the conversation can sit beside a document in a chat `chatWidth` px wide. */
export function dockFits(chatWidth: number): boolean {
  return measured(chatWidth, 'the chat') >= DOC_MIN_PX + DOCK_MIN_PX;
}

/** The docked conversation's width in a chat `chatWidth` px wide (where it fits). */
export function dockWidth(chatWidth: number): number {
  const share: number = Math.round(measured(chatWidth, 'the chat') * DOCK_SHARE);
  return Math.min(DOCK_MAX_PX, Math.max(DOCK_MIN_PX, share));
}
