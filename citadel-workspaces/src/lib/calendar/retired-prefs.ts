/**
 * What an earlier version kept on this device for something the Calendar no longer has. Nothing
 * reads it; it is deleted so that it does not stay in the member's browser for good.
 */

/** Whether the Calendar beside every page was put away; the Calendar lives in its own tab now. */
const RETIRED_PREF_KEYS: readonly string[] = ['calendar.side.putAway'];

/** `forget` deletes one of the app's key-value records on this device. */
export async function forgetRetiredPrefs(forget: (key: string) => Promise<void>): Promise<void> {
  await Promise.all(RETIRED_PREF_KEYS.map(forget));
}
