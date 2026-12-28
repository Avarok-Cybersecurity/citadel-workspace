/**
 * When a downloaded agent update installs by itself: when the member is not using the app, rather
 * than only when no account is signed in. Installing restarts the agent, which signs every account
 * out and hangs up calls, so "not using it" means all of these, across every window of this
 * browser that reports in (window-activity.ts):
 *
 *  - no input in any window for `INTERVAL.AUTO_UPDATE_IDLE_MS`;
 *  - no window is in a call or sharing its screen, uploading or downloading, or holding an
 *    unsent message or an unsaved edit.
 *
 * The agent also installs on its own once every connection that reports activity has been quiet
 * (its updater's policy); a connection that never reports does not hold it back, so the leader
 * reports for the browser (tell-agent-activity.ts). This is the page's own occasion, which it asks
 * for with "install now" (`UpdateApply`). Pure: the windows' reports, the clock and the updater's
 * state are inputs.
 */

/** Why a window is busy, in words the settings can show. */
export type BusyReason = 'call' | 'transfer' | 'draft' | 'unsaved' | 'unsent';

/** What one window last said about itself. */
export interface WindowReport {
  /** When its member last pressed, typed, scrolled or touched in it (ms since the epoch). */
  readonly lastInputMs: number;
  readonly busy: readonly BusyReason[];
  /** When it said so; a window that has stopped reporting (closed, frozen) is left out. */
  readonly reportedMs: number;
}

export type IdleVerdict = { readonly idle: true } | { readonly idle: false; readonly why: string };

const BUSY_WORDS: Readonly<Record<BusyReason, string>> = {
  call: 'a call or screen share is in progress',
  transfer: 'a file is being uploaded or downloaded',
  draft: 'a message is typed but not sent',
  unsaved: 'an edit is not saved yet',
  unsent: "a message hasn't been sent yet",
};

/** The windows still reporting: one silent for longer than `staleMs` is closed or frozen. */
export function liveReports(reports: readonly WindowReport[], nowMs: number, staleMs: number): WindowReport[] {
  return reports.filter((r: WindowReport) => nowMs - r.reportedMs <= staleMs);
}

export function idleVerdict(reports: readonly WindowReport[], nowMs: number, quietMs: number, staleMs: number): IdleVerdict {
  const live: WindowReport[] = liveReports(reports, nowMs, staleMs);
  if (live.length === 0) return { idle: false, why: 'no window has reported in' };
  for (const r of live) {
    const busy: BusyReason | undefined = r.busy[0];
    if (busy !== undefined) return { idle: false, why: BUSY_WORDS[busy] };
  }
  const last: number = Math.max(...live.map((r: WindowReport) => r.lastInputMs));
  if (nowMs - last < quietMs) return { idle: false, why: 'the app was used recently' };
  return { idle: true };
}

export interface UpdaterNow {
  /** The member's setting. */
  readonly autoInstall: boolean;
  /** The version downloaded and verified, ready to install; null when there is none. */
  readonly ready: string | null;
  /** The agent's last updater error: an install that failed is not retried by itself. */
  readonly lastError: string | null;
  /** The versions this browser has already asked to install. */
  readonly asked: ReadonlySet<string>;
}

/**
 * Why a downloaded update is waiting, in words for under the setting: null when the setting is
 * off, nothing is ready, an install failed (its error is shown instead) or one is starting.
 */
export function heldBack(updater: UpdaterNow, verdict: IdleVerdict): string | null {
  if (!updater.autoInstall || updater.ready === null || updater.lastError !== null) return null;
  if (updater.asked.has(updater.ready) || verdict.idle) return null;
  return `Version ${updater.ready} will install once you are away: ${verdict.why}.`;
}

/** The version to install now, or null. */
export function installNow(updater: UpdaterNow, verdict: IdleVerdict): string | null {
  if (!updater.autoInstall || updater.ready === null || updater.lastError !== null) return null;
  if (updater.asked.has(updater.ready) || !verdict.idle) return null;
  return updater.ready;
}
