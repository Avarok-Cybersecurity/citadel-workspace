/**
 * The link hash the menu-bar app opened this page with, held for the page's life in memory only:
 * never stored, never sent (wt-fragment.ts). The link names the UDP port the agent actually bound:
 * its configured port, or one of its fixed fallbacks when the system refused that (wt-ports.ts).
 * A link naming any other port is not used: the page's CSP admits only those ports.
 */
import type { WtLink } from './wt-fragment';

let link: WtLink | null = null;

export function keepWtLink(taken: WtLink | null): void {
  link = taken;
}

/** The link when it names one of `ports` (wtPortsFor), else null. */
export function wtLinkAmong(ports: readonly number[]): WtLink | null {
  return link !== null && ports.includes(link.port) ? link : null;
}
