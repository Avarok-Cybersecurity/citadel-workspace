/**
 * A navigation that keeps the phone's navigation drawer open.
 *
 * Moving through the tree on a phone is a walk: open a space, look at its page,
 * open a room under it. Closing the drawer on every row sent the person back to
 * the hamburger for each step. So the tree's own navigations carry this state,
 * and the drawer's close-on-page-change (close-mobile-sidebar-on-page-change.tsx)
 * leaves them alone; every other page change still closes it.
 */
export interface NavigationDrawerState {
  readonly keepNavigationOpen: true;
}

export const KEEP_NAVIGATION_OPEN: NavigationDrawerState = { keepNavigationOpen: true };

/** Whether a history entry's state asks the drawer to stay as it is. */
export function keepsNavigationOpen(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { keepNavigationOpen?: unknown }).keepNavigationOpen === true;
}
