/**
 * How long to wait before asking for a domain's permissions again.
 *
 * `usePermission` asked once per domain and recorded that it had asked. The
 * guard exists for a good reason — without it, a fetch that keeps returning
 * nothing spins forever — but `fetchPermissionsForDomain` returns `null` on
 * failure rather than throwing, so one timed-out request during workspace
 * start-up looked exactly like a completed one.
 *
 * The domain was then marked asked-for, the cache stayed empty, and nothing
 * ever changed to trigger another attempt: the effect's dependencies only move
 * when a fetch SUCCEEDS. Every permission-gated control on that node stayed
 * disabled for the life of the page. CI caught it as the workspace admin
 * waiting sixty seconds for their own Edit button:
 *
 *   63 × locator resolved to <button disabled ...>Edit</button>
 *
 * A workspace administrator who cannot edit, with no error and nothing to
 * press, is indistinguishable from a permissions bug in the server.
 *
 * Quick at first, then patient, and it never stops while the page is open. It used to give up
 * after the quick attempts, starting again only on a role change, a reconnection or a session
 * switch. A budget spent while the window had lost its place in the account (or before the
 * workspace service knew its session) then left the admin's top-bar mark off for the life of the
 * page (CI, PR #548). The patient tail slows to once a minute, so a domain that cannot be read
 * settles at one cheap request a minute, not a loop. Arithmetic only, testable without a React tree.
 */

/** Waits between the quick attempts, in ms. Once they are spent the answer counts as unanswered. */
export const PERMISSION_RETRY_DELAYS_MS: readonly number[] = [400, 1_200, 3_000];

/** One initial try plus one per quick delay. */
export const MAX_PERMISSION_ATTEMPTS: number = PERMISSION_RETRY_DELAYS_MS.length + 1;

/** Waits after the quick attempts; the last repeats for as long as the page asks. */
export const PERMISSION_PATIENT_DELAYS_MS: readonly number[] = [10_000, 30_000, 60_000];

/** Whether the quick attempts are spent, so the check is reported as unanswered while it goes on. */
export function quickAttemptsSpent(attemptsSoFar: number): boolean {
  return attemptsSoFar >= MAX_PERMISSION_ATTEMPTS;
}

/** How long to wait before attempt number `attemptsSoFar + 1`. */
export function nextRetryDelayMs(attemptsSoFar: number): number {
  if (attemptsSoFar < 1) return 0;
  const quick: number | undefined = PERMISSION_RETRY_DELAYS_MS[attemptsSoFar - 1];
  if (quick !== undefined) return quick;
  const patient: readonly number[] = PERMISSION_PATIENT_DELAYS_MS;
  return patient[Math.min(attemptsSoFar - MAX_PERMISSION_ATTEMPTS, patient.length - 1)];
}
