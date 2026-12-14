/**
 * Opening the registration wizard from the first screen, and knowing that it opened.
 *
 * The first screen draws a new device's greeting until the accounts the device knows have been
 * read, then draws "Welcome back" with a card for each account, and the buttons move down by the
 * height of that list. The app-ready probe matches the greeting's "Create an account", so the
 * press can be aimed at where the button was and land after the redraw, on an account card.
 *
 * Run 49060806154 (batch 4/4, office-chat): the third tab of the three-user pass was declared
 * ready 0.2s before its GetSessionsResponse arrived. Its press opened no wizard, the agent never
 * received a Register, and the final screenshot shows "Welcome back" with the second account
 * card in its hover state, under the spot where the greeting's button had been. The spec then
 * spent 13s skipping wizard steps that were never on screen, 30s waiting to enter a workspace
 * and 45s waiting for it to load, and reported "registered but its workspace never loaded"
 * for an account that had never been submitted.
 *
 * A press has an effect that can be checked: the wizard's first step appears. If it does not,
 * press the button again where it is now, a bounded number of times, and say each time why.
 */
import type { Page } from 'playwright';
import { isVisibleWithin } from './utils.js';

/** How long the first screen's button gets to appear, as before. */
export const BUTTON_WAIT_MS: number = 5_000;
/** How long one press gets to show the wizard's first step; the step is a lazy chunk on a slow runner. */
export const STEP_WAIT_MS: number = 5_000;
/** One press, and two more for a press that the first screen's redraw took away. */
export const OPEN_ATTEMPTS: number = 3;
/** Reading which layout the first screen shows must never wait the default 30s. */
const LAYOUT_READ_MS: number = 500;

export type WizardOpening = 'opened' | 'no-button' | 'did-not-open';

/** "returning", "new device", or "absent" when the first screen is not on the page. */
async function firstScreenLayout(page: Page): Promise<string> {
  const returning: string | null = await page
    .getByTestId('first-screen')
    .getAttribute('data-returning', { timeout: LAYOUT_READ_MS })
    .catch((): null => null);
  if (returning === null) return 'absent';
  return returning === 'true' ? 'returning' : 'new device';
}

type Target = ReturnType<Page['getByTestId']>;

/**
 * Press a first-screen entry `button` until `opened` shows, up to OPEN_ATTEMPTS presses. The first
 * screen redraws as its accounts arrive and drops a tap aimed at the layout before a redraw, so a
 * press is checked by what it opens, never trusted. `label` names the button in the log.
 */
export async function pressUntilOpened(page: Page, button: Target, opened: Target, label: string): Promise<WizardOpening> {
  if (!(await isVisibleWithin(button, BUTTON_WAIT_MS))) return 'no-button';

  for (let attempt: number = 1; attempt <= OPEN_ATTEMPTS; attempt += 1) {
    const before: string = await firstScreenLayout(page);
    // force: in multi-tab tests the leader election re-renders the page continuously, which
    // keeps Playwright's stability check from ever passing. That is also why the press can be
    // aimed at a button that moves before it lands, and why its effect is checked below.
    await button.click({ force: true });
    if (await isVisibleWithin(opened, STEP_WAIT_MS)) {
      if (attempt > 1) console.log(`  "${label}" opened on press ${attempt}`);
      return 'opened';
    }
    const after: string = await firstScreenLayout(page);
    console.log(
      `  Press ${attempt} of "${label}" opened nothing within ${STEP_WAIT_MS}ms ` +
        `(first screen: ${before} when pressed, ${after} now)`,
    );
    if (!(await isVisibleWithin(button, BUTTON_WAIT_MS))) return 'did-not-open';
  }
  return 'did-not-open';
}

export async function openRegistrationWizard(page: Page): Promise<WizardOpening> {
  return pressUntilOpened(page, page.getByTestId('create-account-button'), page.getByTestId('server-address-input'), 'Create an account');
}
