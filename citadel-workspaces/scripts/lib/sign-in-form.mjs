/**
 * Reaching the first screen's sign-in form, for the browser scripts (prove-*.mjs).
 *
 * The form is the first screen's card: on a device with no accounts it is there from the start and
 * there is no button to open it; on one with accounts, "Use another account" (`sign-in-button`)
 * puts it in their place. The integration specs ask the same question through
 * integration-tests/src/lib/sign-in-form.ts, which is TypeScript and built apart from these.
 */
export const SIGN_IN_FORM = '[data-testid="login-form"]';
const USE_ANOTHER_ACCOUNT = '[data-testid="sign-in-button"]';

/** Brings the form up, pressing "Use another account" only where the card shows accounts. */
export async function openSignInForm(page, timeout = 30_000) {
  await page.locator(`${SIGN_IN_FORM}, ${USE_ANOTHER_ACCOUNT}`).first().waitFor({ state: 'visible', timeout });
  if (!(await page.locator(SIGN_IN_FORM).isVisible())) await page.locator(USE_ANOTHER_ACCOUNT).click();
  await page.locator(SIGN_IN_FORM).waitFor({ state: 'visible', timeout });
}
