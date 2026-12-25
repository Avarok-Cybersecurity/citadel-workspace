/**
 * What the page says while the installed agent's changes are not being copied back into this
 * browser (mirror-status.ts). Pure.
 *
 * A mirror fails for two kinds of reason, and they are not the same news:
 * - an update is in flight: the agent is being replaced, the update's press is running, or the
 *   agent and this page were built from different wire types (the page's own update is on its
 *   way). The mirror resumes by itself when the update lands, so that is what is said, at once.
 * - anything else (the socket dropped mid-copy, the agent refused, the browser's store could not
 *   be written): said plainly, and only once it has lasted a grace, since one missed copy in a
 *   ten-second schedule is not news.
 * The update's words are never used for the second kind: they would be false there. Nor are they
 * said for long: an update that is "about to land" lands within minutes, so mirrors that still
 * fail after `updateWindowMs` are failing for some other reason, whatever else is true, and get
 * the plain notice (2026-12-20: the mirror failed on every plain reload of 0.15.32, with no update).
 */

/**
 * What is said while an update is the reason: the owner's wording, to the letter (2026-12-20),
 * straight apostrophe included. Here, not in agent-setup-copy.ts, so it loads with the notice
 * and not with the landing page.
 */
export const UPDATE_LANDING_COPY: string = 'A live update is about to land; your work won\'t be interrupted. Speed ahead!';

export type MirrorNotice = 'none' | 'update-landing' | 'page-outdated' | 'not-copying';

/** What says an update is in flight (lib/update, lib/agent-update). */
export interface UpdateInFlightFacts {
  /** The agent is being replaced right now. */
  readonly restarting: boolean;
  /** The update's press is running, shown or not. */
  readonly pressRunning: boolean;
  /** The agent and this page were built from different wire types. */
  readonly mismatch: boolean;
}

export function updateInFlight(facts: UpdateInFlightFacts): boolean {
  return facts.restarting || facts.pressRunning || facts.mismatch;
}

export interface MirrorNoticeFacts {
  /** The last mirror failed. */
  readonly failing: boolean;
  /** When the mirrors began failing (ms since the epoch); null while they are not. */
  readonly failingSinceMs: number | null;
  readonly updateInFlight: boolean;
  /** The update banner (lib/update/update-surface.ts) is showing: it says the update, so this says nothing. */
  readonly updateBannerShown: boolean;
  /** The agent answers no page as old as this one: only a reload helps. */
  readonly pageOutdated: boolean;
  readonly nowMs: number;
  /** How long a failure with no update behind it must last before it is said. */
  readonly graceMs: number;
  /** How long failing mirrors may be put down to an update in flight. */
  readonly updateWindowMs: number;
}

export function mirrorNotice(facts: MirrorNoticeFacts): MirrorNotice {
  if (!facts.failing || facts.updateBannerShown) return 'none';
  const lasted: number | null = facts.failingSinceMs === null ? null : facts.nowMs - facts.failingSinceMs;
  if (facts.updateInFlight && (lasted === null || lasted < facts.updateWindowMs)) return 'update-landing';
  if (lasted === null || lasted < facts.graceMs) return 'none';
  return facts.pageOutdated ? 'page-outdated' : 'not-copying';
}
