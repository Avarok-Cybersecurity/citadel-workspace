/**
 * Changing a member's app permissions while their app keeps running.
 *
 * The App Store and Settings are pages: a member who opens them leaves the space, and the app in
 * the space's zone closes ("closed: unmount"). A refusal measured then says nothing, because the
 * agent answers a call no window takes with the same `Cancel{Refused}` a refusing window gives
 * (kernel/apps/ihttp `unclaimed_answer`): a closed app and a revoked one look alike. So the
 * change is made in a second window of the same browser, while the first stays in the space with
 * its app running, and the window is closed again before any job, so only the running app's
 * window can answer.
 *
 * The running window learns of the change at once only if a push reaches it, and the kernel tells
 * the members who did not ask (apps_notice.rs). So a refusal is awaited for as long as the
 * page holds an authorisation: AUTHORIZE_CACHE_MS (runtime/peer-authority.ts), which is the design's
 * "a revocation takes effect within a minute".
 */
import type { BrowserContext, Page } from 'playwright';
import { setupConsoleCapture } from './browser.js';
import { pressSessionChip, showsWorkspaceOf } from './multi-window.js';
import { COMPUTE_POOL_ID } from './apps-signing.js';
import { runJob, type JobRun } from './apps-zone.js';
import type { ZoneLog } from './apps.js';

/** runtime/peer-authority.ts AUTHORIZE_CACHE_MS, plus a job's length: the longest a revocation may take. */
export const REVOCATION_MS: number = 60_000 + 15_000;
const WINDOW_MS: number = 60_000;

/** Run `act` in a new window of `context` signed in as `username`, then close that window. */
export async function inAnotherWindow(context: BrowserContext, username: string, label: string, act: (page: Page) => Promise<void>): Promise<void> {
  const page: Page = await context.newPage();
  setupConsoleCapture(page, label, ['error']);
  try {
    if (!(await pressSessionChip(page, username)) || !(await showsWorkspaceOf(page, username, WINDOW_MS))) {
      throw new Error(`${label} did not open ${username}'s workspace`);
    }
    await act(page);
  } finally {
    await page.close();
  }
}

export interface AwaitedRun { readonly run: JobRun; readonly tries: number; readonly ms: number }

/** Run `action` until a run is `wanted`, for at most `budgetMs`; the last run, and how long it took. */
export async function firstRunThat(page: Page, log: ZoneLog, action: 'run-primes' | 'run-sha', peer: string, wanted: (run: JobRun) => boolean, budgetMs: number, jobMs: number): Promise<AwaitedRun> {
  const started: number = Date.now();
  let tries: number = 0;
  for (;;) {
    const run: JobRun = await runJob(page, log, action, peer, jobMs);
    tries += 1;
    if (wanted(run) || Date.now() - started >= budgetMs) return { run, tries, ms: Date.now() - started };
  }
}

/** The app in `page`'s zone has run without closing since line `from` of its log, and runs now. */
export async function ranThroughout(page: Page, log: ZoneLog, from: number): Promise<boolean> {
  const closed: string = `[apps] ${COMPUTE_POOL_ID} (install `;
  const closes: string[] = log.lines.slice(from).filter((l: string) => l.startsWith(closed) && l.includes(') closed: '));
  for (const line of closes) console.log(`  the running app closed: ${line}`);
  const state: string | null = await page.getByTestId('app-zone-host').getAttribute('data-app-state');
  return closes.length === 0 && state === 'running';
}
