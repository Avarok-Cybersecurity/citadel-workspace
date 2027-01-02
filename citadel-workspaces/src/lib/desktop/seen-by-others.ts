/**
 * "Is someone else seeing this desktop?", answered in one place. Whatever must not be put in
 * front of another person (the small pictures of windows in the Shelf start bar: they are older
 * than their windows and show windows that are minimised or covered) asks this and nothing else.
 *
 * The ways a desktop is shown to somebody: this page sending its screen in a call, its view
 * lent, its keyboard lent, and a recording that runs. The desktop learns them through one port
 * (components/desktop/desk-ports.ts `useSeeing`), and `waysSeen` is where what the app knows
 * becomes ways. Today the app can only share its screen: it lends no desktop and records
 * nothing. When it does, that is one more field of `Known` here, and nothing changes where the
 * pictures are.
 *
 * Not a way: that others in a place see WHICH apps a person has open (a desktop's `share`,
 * lib/desktop/strip.ts). That shows names, never the desktop.
 *
 * What cannot be answered: another program that shares or records the screen (a meeting app, the
 * system's recorder). A page is not told, so this says nothing of it, and the setting says so.
 */
export const SEEINGS = ['screen', 'view', 'keyboard', 'recording'] as const;
export type Seeing = (typeof SEEINGS)[number];

/** What the app knows of who is looking. */
export interface Known {
  /** This page is sending its screen in a call. */
  readonly screenShared: boolean;
}

export function waysSeen(known: Known): Seeing[] {
  return known.screenShared ? ['screen'] : [];
}

export function seenByOthers(ways: readonly Seeing[]): boolean {
  return ways.length > 0;
}

/** Said beside the choice of a bar with pictures, in these words. */
export const UNSEEN_WATCHERS: string = 'Another program that shares or records your screen does not tell this page: pictures stay while it runs.';
