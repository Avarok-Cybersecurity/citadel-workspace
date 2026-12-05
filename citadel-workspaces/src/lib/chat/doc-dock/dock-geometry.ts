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
 *
 * A person may drag the conversation wider or narrower (its separator): between DOCK_MIN_PX and
 * DOCK_RESIZE_MAX_PX, and never so wide that the document drops under DOC_MIN_PX.
 */

/** The narrowest the document column becomes while the conversation is docked beside it. */
export const DOC_MIN_PX: number = 480;
/** The narrowest docked conversation: a bubble and the composer's controls still fit. */
export const DOCK_MIN_PX: number = 320;
/** Past this a docked conversation only spreads its lines; the rest of the width is the document's. */
export const DOCK_MAX_PX: number = 420;
/** The widest a person may drag the docked conversation: past it the document is the narrower pane. */
export const DOCK_RESIZE_MAX_PX: number = 720;
/** How far one arrow key moves the separator. */
export const DOCK_KEY_STEP_PX: number = 16;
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

export interface DockWidthRange {
  readonly min: number;
  readonly max: number;
}

/** How narrow and how wide a person may make the docked conversation in a chat `chatWidth` px wide. */
export function dockWidthRange(chatWidth: number): DockWidthRange {
  const room: number = measured(chatWidth, 'the chat') - DOC_MIN_PX;
  return { min: DOCK_MIN_PX, max: Math.max(DOCK_MIN_PX, Math.min(DOCK_RESIZE_MAX_PX, room)) };
}

/** `width`, rounded and held inside `range`. */
export function clampDockWidth(width: number, range: DockWidthRange): number {
  return Math.min(range.max, Math.max(range.min, Math.round(measured(width, 'the width'))));
}

/**
 * The docked conversation's width in a chat `chatWidth` px wide (where it fits): the width the
 * person chose, held inside the range this chat allows, or, with none chosen (null), a share of it.
 */
export function dockWidth(chatWidth: number, chosen: number | null): number {
  const wanted: number = chosen ?? Math.min(DOCK_MAX_PX, chatWidth * DOCK_SHARE);
  return clampDockWidth(wanted, dockWidthRange(chatWidth));
}

/** Where a key moves the separator (the conversation's width), or null for a key it does not answer. */
export function keyedDockWidth(key: string, current: number, range: DockWidthRange): number | null {
  switch (key) {
    // The conversation is on the right: moving its edge left widens it.
    case 'ArrowLeft': case 'ArrowUp': return clampDockWidth(current + DOCK_KEY_STEP_PX, range);
    case 'ArrowRight': case 'ArrowDown': return clampDockWidth(current - DOCK_KEY_STEP_PX, range);
    case 'Home': return range.min;
    case 'End': return range.max;
    default: return null;
  }
}
