/**
 * Reaching the first screen's sign-in form.
 *
 * The sign-in form is the first screen's card, in the page (owner-approved design, 2026-12-14). On a
 * device with no accounts it is there from the start and there is no button to open it. On one with
 * accounts the card shows them, and "Use another account" (`sign-in-button`) puts the form in their
 * place. A spec that pressed `sign-in-button` first now finds no button on a new device and has to ask
 * which of the two it is on: this does that, once, for every spec.
 */
import type { Page } from 'playwright';

/** The form in the card, whichever way it got there. */
export const SIGN_IN_FORM: string = '[data-testid="login-form"]';
/** "Use another account", drawn only on a device with accounts. */
const USE_ANOTHER_ACCOUNT: string = '[data-testid="sign-in-button"]';
/**
 * The first screen's way into sign-in, whichever the device draws: the form's submit on a new
 * device, "Use another account" on one with accounts. Specs share one agent, so a cleared browser
 * can still be shown accounts.
 */
export const SIGN_IN_ENTRY: string = `${SIGN_IN_FORM} [data-testid="login-submit"], ${USE_ANOTHER_ACCOUNT}`;

export type SignInFormOpening = 'shown' | 'opened' | 'absent';

/**
 * Brings the sign-in form up and says how: already `shown` (a new device), `opened` by pressing
 * "Use another account", or `absent` when neither appeared within `timeout`.
 */
export async function openSignInForm(page: Page, timeout: number): Promise<SignInFormOpening> {
  const either = await page
    .locator(`${SIGN_IN_FORM}, ${USE_ANOTHER_ACCOUNT}`)
    .first()
    .waitFor({ state: 'visible', timeout })
    .then((): boolean => true)
    .catch((): boolean => false);
  if (!either) return 'absent';
  if (await page.locator(SIGN_IN_FORM).isVisible()) return 'shown';
  await page.locator(USE_ANOTHER_ACCOUNT).click();
  const opened = await page
    .locator(SIGN_IN_FORM)
    .waitFor({ state: 'visible', timeout })
    .then((): boolean => true)
    .catch((): boolean => false);
  return opened ? 'opened' : 'absent';
}
