/**
 * Opening an account that is still signed in on this computer, from its card on the first screen.
 *
 * - In this browser, with no window on it: it opens, and nothing is asked. Also with another account
 *   open in the first tab.
 * - In a browser whose storage was cleared: it cannot show that it may open the account, so its
 *   sign-in opens at once and says why. Signing in opens the session the agent still has, with its
 *   chat and with what was sent to it meanwhile.
 * - In that same browser while another window has the account: "open it here too?".
 *
 * Alice and Carol share a browser. Bob, Alice's contact, has one of his own, closed whole before the
 * cleared one opens him: his session then has no window at all, and Alice writes to him meanwhile.
 */
import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/answered-test.js';
import {
  acceptP2PRequest, closeAnyModals, config, createAccount, createBrowser, openConversation, p2pRegister, sendMessage,
  waitForP2PChannelReady, waitForWorkspaceLoaded,
} from '../lib/index.js';
import { chatBubbles, pressSessionChip, showsWorkspaceOf, watchSessionPrompts, type PromptWatch } from '../lib/multi-window.js';
import { SIGN_IN_FORM } from '../lib/sign-in-form.js';

const STAMP: string = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const ALICE: string = `pw_open_alice_${STAMP}`;
const CAROL: string = `pw_open_carol_${STAMP}`;
const BOB: string = `pw_open_bob_${STAMP}`;
const PASSWORD: string = config.DEFAULT_PASSWORD;
const BEFORE: string = `before ${STAMP}`;
const MEANWHILE: string = `while nobody looks ${STAMP}`;
const NOTHING_ASKED: Readonly<Record<string, number>> = { 'open-here-too': 0, 'takeover-question': 0, 'held-elsewhere': 0 };

let browser: Browser;
let context: BrowserContext;
let prompts: PromptWatch;
let alice: Page;

const signInDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Sign in' }).locator(SIGN_IN_FORM);

/** The kinds of request the page sends its agent, as they go out. */
function requestsOf(page: Page): string[] {
  const kinds: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', ({ payload }) => {
    if (typeof payload !== 'string') return;
    for (const kind of ['AttachSession', 'Connect']) if (payload.includes(`"${kind}":`)) kinds.push(kind);
  }));
  return kinds;
}

async function register(page: Page, username: string): Promise<void> {
  expect(await createAccount(page, username, { isFirstUser: false, password: PASSWORD, uxTracker: null }), `register ${username}`).toBe(true);
  expect(await waitForWorkspaceLoaded(page, 60_000), `${username}'s workspace loads`).toBe(true);
  await closeAnyModals(page);
}

async function opensWithNothingAsked(username: string): Promise<Page> {
  prompts.reset();
  const page: Page = await context.newPage();
  expect(await pressSessionChip(page, username), `${username}'s card`).toBe(true);
  expect(await showsWorkspaceOf(page, username, 60_000), `${username}'s workspace opens`).toBe(true);
  await expect(signInDialog(page)).toHaveCount(0);
  expect(prompts.seen()).toEqual(NOTHING_ASKED);
  return page;
}

test.describe.serial('An account that is still signed in', () => {
  test.beforeAll(async () => {
    test.setTimeout(600_000);
    ({ browser, context } = await createBrowser());
    prompts = await watchSessionPrompts(context, 'this browser');
    alice = await context.newPage();
    await register(alice, ALICE);
  });

  test.afterAll(async () => {
    await browser?.close();
  });

  test('opens in a new tab with nothing asked, when its only tab was closed', async () => {
    test.setTimeout(240_000);
    await alice.close();
    alice = await opensWithNothingAsked(ALICE);
  });

  test('opens in a second tab with nothing asked, while the first shows another account', async () => {
    test.setTimeout(240_000);
    const carol: Page = await context.newPage();
    await register(carol, CAROL);
    await carol.close();
    await (await opensWithNothingAsked(CAROL)).close();
  });

  test('asks a browser with cleared storage to sign in, says why, and loses nothing', async () => {
    test.setTimeout(900_000);
    const bobs: { browser: Browser; context: BrowserContext } = await createBrowser();
    try {
      const bob: Page = await bobs.context.newPage();
      await register(bob, BOB);
      expect(await p2pRegister(alice, ALICE, BOB), 'Alice asks Bob').toBe(true);
      expect(await acceptP2PRequest(bob, BOB, null, ALICE), 'Bob accepts').toBe(true);
      expect(await waitForP2PChannelReady(alice, ALICE, BOB), 'Alice reaches Bob').toBe(true);
      expect(await waitForP2PChannelReady(bob, BOB, ALICE), 'Bob reaches Alice').toBe(true);
      expect(await openConversation(alice, ALICE, BOB), 'Alice opens the chat').toBe(true);
      expect(await sendMessage(alice, ALICE, BEFORE), 'Alice writes').toBe(true);
      expect(await openConversation(bob, BOB, ALICE), 'Bob opens the chat').toBe(true);
      await expect(chatBubbles(bob, BEFORE)).toHaveCount(1, { timeout: 60_000 });
    } finally {
      await bobs.browser.close();
    }
    expect(await sendMessage(alice, ALICE, MEANWHILE), 'Alice writes while nobody looks').toBe(true);

    const cleared: { browser: Browser; context: BrowserContext } = await createBrowser();
    try {
      const asked: PromptWatch = await watchSessionPrompts(cleared.context, 'cleared browser');
      const page: Page = await cleared.context.newPage();
      const sent: string[] = requestsOf(page);
      expect(await pressSessionChip(page, BOB), "Bob's card").toBe(true);
      const form: Locator = signInDialog(page);
      await expect(form).toBeVisible({ timeout: 30_000 });
      const dialog: Locator = page.getByRole('dialog', { name: 'Sign in' });
      await expect(dialog).toContainText("is still signed in. Confirm it's you to open it in this browser.");
      await expect(dialog).not.toContainText(/another (browser )?window/i);
      expect(asked.seen(), 'no question about another window').toEqual(NOTHING_ASKED);

      await expect(form.locator('#username')).toHaveValue(BOB);
      await form.locator('#password').fill(PASSWORD);
      await form.getByTestId('login-submit').click();
      expect(await showsWorkspaceOf(page, BOB, 60_000), "Bob's workspace opens").toBe(true);
      expect(sent, 'the session the agent has, not a new one').toContain('AttachSession');
      expect(sent).not.toContain('Connect');

      expect(await openConversation(page, BOB, ALICE), 'Bob opens the chat').toBe(true);
      await expect(chatBubbles(page, BEFORE)).toHaveCount(1, { timeout: 60_000 });
      await expect(chatBubbles(page, MEANWHILE)).toHaveCount(1, { timeout: 60_000 });
      expect(asked.seen()).toEqual(NOTHING_ASKED);

      // Alice's window does have her account: that browser is asked, and never sent to the form.
      const second: Page = await cleared.context.newPage();
      expect(await pressSessionChip(second, ALICE), "Alice's card").toBe(true);
      await expect(second.getByRole('alertdialog').filter({ hasText: `${ALICE} is open in another window` })).toBeVisible({ timeout: 30_000 });
      await expect(signInDialog(second)).toHaveCount(0);
      expect(asked.seen()['takeover-question']).toBe(1);
    } finally {
      await cleared.browser.close();
    }
  });
});
