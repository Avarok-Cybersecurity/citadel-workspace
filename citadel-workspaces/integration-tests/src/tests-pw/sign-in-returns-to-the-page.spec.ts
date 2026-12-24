/**
 * A signed-out visitor who opens a signed-in page lands back on it after signing in, query and
 * all, at 390px and 1280px. Before, every one of the six pages behind the workspace loader went to
 * /connect after 5 s and the address was lost: sign-in ended on /workspace whatever was asked.
 *
 * One account, signed out between cases. The visitor is sent away from the page (to the server
 * picker, the agent page or sign-in), comes back to the landing page in the same tab, signs in
 * there, and must arrive at exactly the page asked for. Arrival is read from the navigation log,
 * not the final address: /groups/<id> for a group nobody has is opened and then left for
 * /workspace by GroupChatPage, as it should be.
 *
 * Negative case: `/?continue=//evil.example` keeps nothing, and sign-in lands on /workspace of this
 * origin.
 */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test } from '../fixtures/answered-test.js';
import { closeAnyModals, config, createAccount, createBrowser, disconnectViaTopBar, waitForAppReady, waitForWorkspaceLoaded } from '../lib/index.js';
import { openSignInForm } from '../lib/sign-in-form.js';
import { isVisibleWithin } from '../lib/utils.js';

const USERNAME: string = `pw_return_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD: string = config.DEFAULT_PASSWORD;

/** One per page behind WorkspaceLoader (app-routes.tsx), each with a query to carry. */
const PAGES: readonly string[] = [
  '/workspace?nodeId=workspace-root',
  '/messages?probe=1',
  '/directory?probe=2',
  '/groups/no-such-group?probe=3',
  '/settings?probe=4',
  '/settings/privacy?probe=5',
];
const VIEWPORTS: readonly { name: string; width: number; height: number }[] = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
];

let browser: Browser;
let context: BrowserContext;
let page: Page;
/** Every address the tab was at, in order, path and query only (history navigations included). */
let visited: string[] = [];

function here(url: string): string {
  const u: URL = new URL(url);
  return `${u.pathname}${u.search}`;
}

async function signIn(): Promise<void> {
  if (!(await isVisibleWithin(page.getByTestId('first-screen'), 2_000))) {
    await page.goto(config.BASE_URL, { waitUntil: 'commit', timeout: 60_000 });
    await waitForAppReady(page, 60_000);
  }
  expect(await openSignInForm(page, 30_000)).not.toBe('absent');
  await page.locator('input#username').fill(USERNAME);
  await page.locator('input#password').fill(PASSWORD);
  const advanced = page.getByTestId('login-advanced-options');
  if (await isVisibleWithin(advanced, 2_000)) {
    await advanced.click();
    const server = page.locator('input#server');
    if (await isVisibleWithin(server, 2_000)) await server.fill(config.WORKSPACE_SERVER);
  }
  await page.getByTestId('login-submit').click();
}

async function signOut(): Promise<void> {
  expect(await waitForWorkspaceLoaded(page, 60_000), 'the workspace loads before signing out').toBe(true);
  await closeAnyModals(page);
  expect(await disconnectViaTopBar(page, USERNAME, null), 'signed out').toBe(true);
}

test.describe.serial('Sign-in returns to the page that was asked for', () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    ({ browser, context } = await createBrowser());
    page = await context.newPage();
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) visited.push(here(frame.url())); });
    expect(await createAccount(page, USERNAME, { isFirstUser: false, password: PASSWORD, uxTracker: null }), 'registered').toBe(true);
    await signOut();
  });

  test.afterAll(async () => {
    await browser?.close();
  });

  for (const viewport of VIEWPORTS) {
    for (const asked of PAGES) {
      test(`${viewport.name}: ${asked}`, async ({}, testInfo) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const path: string = asked.split('?')[0];
        await page.goto(`${config.BASE_URL}${asked}`, { waitUntil: 'commit', timeout: 60_000 });
        await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000, message: 'a signed-out visitor is sent to sign in' }).not.toBe(path);
        await page.screenshot({ path: testInfo.outputPath(`${viewport.name}-sent-away.png`) });

        visited = [];
        await signIn();
        await expect.poll(() => visited, { timeout: 90_000, message: `sign-in arrives at ${asked}` }).toContain(asked);
        await page.screenshot({ path: testInfo.outputPath(`${viewport.name}-arrived.png`) });
        await signOut();
      });
    }

    test(`${viewport.name}: a foreign return is refused`, async ({}, testInfo) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`${config.BASE_URL}/?continue=${encodeURIComponent('//evil.example/workspace')}`, { waitUntil: 'commit', timeout: 60_000 });
      await waitForAppReady(page, 60_000);
      expect(new URL(page.url()).searchParams.has('return'), 'the key is taken out of the address').toBe(false);
      await signIn();
      expect(await waitForWorkspaceLoaded(page, 60_000)).toBe(true);
      expect(new URL(page.url()).origin).toBe(new URL(config.BASE_URL).origin);
      expect(new URL(page.url()).pathname).toBe('/workspace');
      await page.screenshot({ path: testInfo.outputPath(`${viewport.name}-foreign-refused.png`) });
      await signOut();
    });
  }
});
