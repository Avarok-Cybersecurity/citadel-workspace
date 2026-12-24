/**
 * Owner report, 2026-12-22: with the agent running, the menu bar's account row and a native
 * notice's link (`/?account=<name>&server=<host>&open=<target>`, agent kernel/notices) opened
 * sign-in for an account that was signed in, and then the workspace without the call or message
 * the link was for.
 *
 * Here the account's session is live in the agent. A NEW tab, as the menu bar or a notice opens
 * one, follows the link, must never show the sign-in form, and must land on the link's item:
 * the conversation (`conversation:<cid>`), and Settings (`settings:notifications`). The form is
 * sampled every 100 ms for the whole way, so a sign-in that flashes and is replaced still fails.
 *
 * Control: the same link for an account the agent does NOT hold opens the sign-in form with its
 * name, so the sampler is shown able to see the form.
 */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test } from '../fixtures/answered-test.js';
import { closeAnyModals, config, createAccount, createBrowser, waitForAppReady, waitForWorkspaceLoaded } from '../lib/index.js';
import { SIGN_IN_FORM } from '../lib/sign-in-form.js';

const STAMP: string = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const USERNAME: string = `pw_traylink_${STAMP}`;
const NOBODY: string = `pw_traynone_${STAMP}`;
/** Any well-formed peer: the conversation opens by address whether or not it has messages. */
const PEER_CID: string = '424242';

let browser: Browser;
let context: BrowserContext;

function accountLink(username: string, open: string): string {
  const params: URLSearchParams = new URLSearchParams({ account: username, server: config.WORKSPACE_SERVER, open });
  return `${config.BASE_URL}/?${params.toString()}`;
}

/** Follows `link` in a new tab, sampling for the sign-in form until `arrived` holds or it times out. */
async function follow(link: string, arrived: (url: URL) => boolean): Promise<{ page: Page; signInSeen: boolean; arrivedAt: URL | null }> {
  const page: Page = await context.newPage();
  let signInSeen: boolean = false;
  await page.goto(link, { waitUntil: 'commit', timeout: 60_000 });
  const deadline: number = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await page.locator(SIGN_IN_FORM).isVisible().catch(() => false)) signInSeen = true;
    const url: URL = new URL(page.url());
    if (arrived(url)) return { page, signInSeen, arrivedAt: url };
    await page.waitForTimeout(100);
  }
  return { page, signInSeen, arrivedAt: null };
}

test.describe.serial('A menu-bar or notice link opens its item in the live session', () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    ({ browser, context } = await createBrowser());
    const first: Page = await context.newPage();
    expect(await createAccount(first, USERNAME, { isFirstUser: false, password: config.DEFAULT_PASSWORD, uxTracker: null }), 'registered').toBe(true);
    expect(await waitForWorkspaceLoaded(first, 60_000)).toBe(true);
    await closeAnyModals(first);
    // The owner's case: the browser closed, the agent still holding the session.
    await first.close();
  });

  test.afterAll(async () => {
    await browser?.close();
  });

  for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
    test(`${viewport.name}: a notice's conversation link lands on the conversation, no sign-in`, async ({}, testInfo) => {
      test.setTimeout(180_000);
      const { page, signInSeen, arrivedAt } = await follow(accountLink(USERNAME, `conversation:${PEER_CID}`), (url: URL) => url.pathname === '/workspace' && url.search.includes(PEER_CID));
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.screenshot({ path: testInfo.outputPath(`${viewport.name}-conversation.png`) });
      expect(signInSeen, 'the sign-in form never showed').toBe(false);
      expect(arrivedAt, `landed on the conversation (at ${page.url()})`).not.toBeNull();
      await page.close();
    });

    test(`${viewport.name}: the tray's settings link lands on Settings, no sign-in`, async ({}, testInfo) => {
      test.setTimeout(180_000);
      const { page, signInSeen, arrivedAt } = await follow(accountLink(USERNAME, 'settings:notifications'), (url: URL) => url.pathname.startsWith('/settings'));
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.screenshot({ path: testInfo.outputPath(`${viewport.name}-settings.png`) });
      expect(signInSeen, 'the sign-in form never showed').toBe(false);
      expect(arrivedAt, `landed on Settings (at ${page.url()})`).not.toBeNull();
      await page.close();
    });
  }

  test('control: an account the agent does not hold is shown sign-in, with its name', async () => {
    test.setTimeout(180_000);
    const page: Page = await context.newPage();
    await page.goto(accountLink(NOBODY, `conversation:${PEER_CID}`), { waitUntil: 'commit', timeout: 60_000 });
    await waitForAppReady(page, 60_000);
    await expect(page.locator(SIGN_IN_FORM)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('input#username')).toHaveValue(NOBODY);
    await page.close();
  });
});
