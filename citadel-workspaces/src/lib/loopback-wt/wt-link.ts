/**
 * The link hash the menu-bar app opened this page with, held for the page's life in memory only:
 * never stored, never sent (wt-fragment.ts). A link for another port than the agent this page
 * is configured for is not used: the page's CSP admits only that port, and the agent listens on
 * no other.
 */
import type { WtLink } from './wt-fragment';

let link: WtLink | null = null;

export function keepWtLink(taken: WtLink | null): void {
  link = taken;
}

/** The link's hash when it names `port`, else null. */
export function wtLinkHashFor(port: number): string | null {
  return link !== null && link.port === port ? link.hash : null;
}
