/**
 * Whether the software keyboard is open, and how little it has left, from measured height alone.
 *
 * While someone types on a touch device the conversation comes first and everything else gives way
 * in order as height shrinks (styles/keyboard.css holds what gives way; this holds when):
 *
 *   open   the keyboard is up. The top bar, a space's rules, the tab row and the line under the
 *          message box step aside; a slim row with the chat's name stays.
 *   tight  it is up and very little is left (a phone on its side). The name row goes too and the
 *          message box becomes one compact row.
 *
 * No device names and no user agent: a keyboard is "the page someone can see became much shorter
 * than the page". iOS keeps the layout viewport's height and shrinks only the visual one; Android
 * shrinks both (interactive-widget=resizes-content), so the visible height is also compared with the
 * tallest it has been at this width. Each width has its own tallest: a phone turned on its side is
 * short, not typing.
 */

export type KeyboardState = 'closed' | 'open' | 'tight';

export interface ViewRoom {
  /** CSS px of the visual viewport. */
  readonly width: number;
  readonly visualHeight: number;
  /** CSS px the page has with no keyboard, as far as the browser says (0 when it does not). */
  readonly layoutHeight: number;
  /** A finger is the pointer: only then is there a software keyboard to make room for. */
  readonly touch: boolean;
  readonly scale: number;
}

/**
 * A keyboard takes at least this much. A browser bar sliding away takes about 50 to 110 px and must
 * not count; the shortest keyboard measured (iPhone SE on its side, Safari's bar alone) took 160.
 */
export const KEYBOARD_SHRINK_PX: number = 140;
/**
 * Under this, the name row and the message box's second line no longer fit beside a message.
 * Measured in Safari: an iPhone SE upright keeps 321 px while typing, on its side 81.
 */
export const TIGHT_BELOW_PX: number = 240;
/** As keyboard-inset.ts: above this the person has zoomed in, and the visual viewport is a window, not the room. */
const ZOOMED_SCALE: number = 1.01;

/** Remembers the tallest each width has been; call it with every reading. */
export function keyboardJudge(): (room: ViewRoom) => KeyboardState {
  const tallest: Map<number, number> = new Map();
  return (room: ViewRoom): KeyboardState => {
    if (!room.touch || room.scale > ZOOMED_SCALE) return 'closed';
    const width: number = Math.round(room.width);
    const full: number = Math.max(tallest.get(width) ?? 0, room.visualHeight, room.layoutHeight);
    tallest.set(width, Math.max(tallest.get(width) ?? 0, room.visualHeight));
    if (full - room.visualHeight < KEYBOARD_SHRINK_PX) return 'closed';
    return room.visualHeight < TIGHT_BELOW_PX ? 'tight' : 'open';
  };
}
