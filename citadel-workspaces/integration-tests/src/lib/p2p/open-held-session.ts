/**
 * Opening a session the agent still has from its card on the first screen, and what a refusal means.
 */
import type { Page } from 'playwright';
import { waitForWorkspaceLoaded } from '../modals.js';
import { takeScreenshot } from '../screenshots.js';
import { SIGN_IN_FORM } from '../sign-in-form.js';

/**
 * Whether this browser can show that it may open the session. `kept-its-storage`: it can, so a
 * refusal is a fault of the product and fails the test. `new-here`: a new or cleared browser
 * cannot, and is asked to sign in.
 */
export type BrowserStanding = 'kept-its-storage' | 'new-here';

/** Thrown, never answered with a sign-in: signing in would hide what this browser lost. */
export class SessionNotOpenedError extends Error {
  constructor(username: string) {
    super(`${username} is still signed in and this browser kept its storage, but the session did not open from its card`);
    this.name = 'SessionNotOpenedError';
  }
}

const OPENS_WITHIN_MS: number = 45_000;

/** `not-joined`: another window has it, or nothing came of the press; only for a browser that is new here. */
export type HeldSession = 'opened' | 'signed-in' | 'not-joined';

/** After the press on `username`'s card. */
export async function openHeldSession(page: Page, username: string, password: string, browser: BrowserStanding): Promise<HeldSession> {
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  const asked = dialog.locator(SIGN_IN_FORM);
  const elsewhere = page.getByRole('alertdialog').filter({ hasText: 'is open in another window' });
  const answered: 'loaded' | 'asked' = await Promise.race([
    waitForWorkspaceLoaded(page, OPENS_WITHIN_MS).then((): 'loaded' => 'loaded'),
    asked.or(elsewhere).first().waitFor({ state: 'visible', timeout: OPENS_WITHIN_MS })
      .then((): 'asked' => 'asked', (): Promise<never> => new Promise<never>((): void => undefined)),
  ]);
  if (answered === 'loaded' && await waitForWorkspaceLoaded(page, 1_000)) return 'opened';
  await takeScreenshot(page, `${username}_session_not_opened`);
  const why: string = (await asked.isVisible()) ? await dialog.innerText() : '';
  // Signed out between the list and the press: there was no session to refuse.
  if (browser === 'kept-its-storage' && !why.includes('is signed out')) throw new SessionNotOpenedError(username);
  if (why === '') return 'not-joined';
  console.log(`  ${username}: signing in, as asked`);
  await asked.locator('#password').fill(password);
  await asked.getByTestId('login-submit').click();
  return await waitForWorkspaceLoaded(page, OPENS_WITHIN_MS) ? 'signed-in' : 'not-joined';
}
