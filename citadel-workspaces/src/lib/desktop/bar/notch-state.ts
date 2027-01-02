/**
 * The notch's state and what Escape does, as a pure function of what happened. At rest it says the
 * place, who can see it and the way out; it grows while it is pointed at or has the keyboard, and
 * for a moment when the desktop has just filled the screen; pressed, it opens.
 *
 * Escape goes one step at a time: what is open closes; with nothing open the notch says that once
 * more leaves full screen; once more while it says so leaves. Any other key takes the offer back.
 */
import type { NotchView } from './bar-room';

export interface NotchState {
  readonly near: boolean;
  /** Shown grown because full screen has just begun. */
  readonly announcing: boolean;
  /** The keyboard is in it. */
  readonly reached: boolean;
  readonly open: boolean;
  readonly hint: boolean;
}
export const NOTCH_AT_REST: NotchState = { near: false, reached: false, announcing: false, open: false, hint: false };
/** How long it stays grown after full screen began, and how long the offer to leave stands. */
export const ANNOUNCE_MS: number = 4000;
export const HINT_MS: number = 4000;

export type NotchEvent = 'near' | 'away' | 'reached' | 'left' | 'press' | 'close' | 'filled' | 'unfilled' | 'announced' | 'hint' | 'unhint';
export function notchNext(now: NotchState, event: NotchEvent): NotchState {
  switch (event) {
    case 'near': return now.near ? now : { ...now, near: true };
    case 'away': return now.near ? { ...now, near: false } : now;
    case 'reached': return now.reached ? now : { ...now, reached: true };
    case 'left': return now.reached ? { ...now, reached: false } : now;
    case 'press': return { ...now, open: !now.open, hint: false };
    case 'close': return now.open || now.hint ? { ...now, open: false, hint: false } : now;
    case 'filled': return { ...now, open: false, hint: false, announcing: true };
    case 'unfilled': return { ...now, open: false, hint: false, announcing: false };
    case 'announced': return now.announcing ? { ...now, announcing: false } : now;
    case 'hint': return { ...now, open: false, hint: true };
    case 'unhint': return now.hint ? { ...now, hint: false } : now;
  }
}
export function notchView({ near, reached, announcing, open, hint }: NotchState, grows: boolean): NotchView {
  if (hint) return 'hint';
  if (open) return 'menu';
  return (near || reached || announcing) && grows ? 'grown' : 'rest';
}

/** What Escape does when nothing on the page took it. `asksTwice`: a second press can be promised, so the first only says so. */
export type EscapeStep = 'close' | 'hint' | 'leave' | 'nothing';
export function escapeStep({ open, hint }: NotchState, filled: boolean, asksTwice: boolean): EscapeStep {
  if (open) return 'close';
  if (!filled) return 'nothing';
  return hint || !asksTwice ? 'leave' : 'hint';
}
