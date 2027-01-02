/**
 * How much height an app's place needs, in one place: the place asks for it itself (its loading
 * frame and its page stand on it), and a desktop window holding a place is never made lower than
 * this plus what stands above it (lib/desktop/window-geometry.ts), so the two cannot drift apart.
 */
/** The least height an app's place is drawn at, in px. */
export const APP_PLACE_MIN_H: number = 320;
/** Room for the line above a place that says who sees it (AppWhoSees), on two lines of text, in px. */
export const WHO_SEES_ROOM: number = 42;
