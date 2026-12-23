/**
 * The names of what the identity rules announce, and the words shown for them, on their own.
 *
 * The call's provider is mounted with the app and listens for these; the rules that raise them
 * load with a call. Kept apart so that listening does not bring the rules onto the landing page.
 */

/** This window stood down because the caller named another as the one that answered. */
export const CALL_ANSWERED_ELSEWHERE: 'call:answered-elsewhere' = 'call:answered-elsewhere';
/** The set of peers whose media another window holds changed. */
export const CALL_HELD_ELSEWHERE: 'call:held-elsewhere' = 'call:held-elsewhere';
/** The notice's button: this window takes the call's media over. */
export const CALL_MOVE_HERE: 'call:move-here' = 'call:move-here';

export const OPEN_IN_ANOTHER_WINDOW: string = 'This call is open in another window.';
export const MOVE_IT_HERE: string = 'Move it here';
export const MOVED_TO_ANOTHER_WINDOW_NOTICE: string = 'This call moved to another Citadel window.';
