/**
 * What a person sees, and keeps, when the agent their page runs goes away under an open chat.
 *
 * Found in the real app: an agent that stopped without an error was never noticed, so a page that
 * came back from the background stayed dead until it was reloaded. One that crashed was back in a
 * second, under a red dialog that took the keyboard: the message being typed went to the dialog.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { agentsStarted, crashAgent, setInFront, signUpWithInPageAgent, startTlsEdge, stopAgent, type InPageUser, type TlsEdge } from '../lib/in-page-agent.js';
import { openConversation, sendMessage, verifyMessageReceived } from '../lib/index.js';
import { openChatFromMemberList } from './messaging-trust-helpers.js';
import { test } from '../fixtures/answered-test.js';

/** The page's own bounds for a silent agent (in-page-agent.ts `liveness`), and a start after them. */
const REPLACED_WITHIN_MS: number = 25_000;

const composer = (page: Page): Locator => page.getByTestId('p2p-message-input').first();
const bubble = (page: Page, text: string): Locator => page.locator('[data-message-id]').filter({ hasText: text });

async function say(from: InPageUser, to: InPageUser, text: string): Promise<void> {
  expect(await sendMessage(from.page, from.username, text), `${from.username} sends "${text}"`).toBe(true);
  expect(await verifyMessageReceived(to.page, to.username, text, 60_000), `${to.username} receives "${text}"`).toBe(true);
}

interface SeenWindow extends Window { alarms: string[] }

/** Keeps every alarm the page draws, however briefly: the dialog was up for a tenth of a second. */
const keepAlarms = (page: Page): Promise<void> => page.evaluate((): void => {
  const alarms: string[] = [];
  (window as unknown as SeenWindow).alarms = alarms;
  new MutationObserver((): void => {
    if (document.querySelector('[data-testid="connection-retry-modal"]')) alarms.push('the connection dialog');
    if (document.querySelector('[data-testid="agent-down-banner"]')) alarms.push('the agent-down banner');
  }).observe(document.body, { childList: true, subtree: true, attributes: true });
});
const alarms = (page: Page): Promise<string[]> => page.evaluate((): string[] => [...new Set((window as unknown as SeenWindow).alarms)]);

test.describe('an in-page agent that goes away under an open chat', () => {
  test.setTimeout(420_000);
  let edge: TlsEdge;
  let alice: InPageUser;
  let bob: InPageUser;

  test.beforeAll(async () => { edge = await startTlsEdge(); });
  test.afterAll(() => edge?.close());

  test.beforeEach(async () => {
    alice = await signUpWithInPageAgent('alice', edge);
    bob = await signUpWithInPageAgent('bob', edge);
    await openChatFromMemberList(alice.page, bob.username);
    expect(await openConversation(bob.page, bob.username, alice.username), 'Bob opens the chat').toBe(true);
    await say(alice, bob, 'before, from Alice');
    await say(bob, alice, 'before, from Bob');
  });

  test.afterEach(async () => {
    await alice?.browser.close();
    await bob?.browser.close();
  });

  // A send is drawn in the chat at Enter and the composer clears (lib/chat/transport/optimistic-send.ts):
  // one the agent did not take stays where it was, marked failed with Retry, and its words are never
  // put back in the composer.
  test('a message sent as it crashes stays in the chat, marked not sent, and goes once when retried', async () => {
    const text: string = 'typed at the moment of the crash';
    await keepAlarms(alice.page);
    await crashAgent(alice.page);
    await composer(alice.page).fill(text);
    await composer(alice.page).press('Enter');

    const sent: Locator = bubble(alice.page, text);
    await expect(sent.getByTestId('message-status-failed')).toBeVisible({ timeout: 60_000 });
    await expect(composer(alice.page)).toHaveValue('');
    // Nothing sends it by itself, the recovered session included.
    await say(bob, alice, 'after the crash, from Bob');
    await expect(sent.getByTestId('message-status-failed')).toBeVisible();
    await expect(bubble(bob.page, text)).toHaveCount(0);

    await sent.getByTestId('message-retry').click();
    await expect(bubble(bob.page, text)).toHaveCount(1, { timeout: 60_000 });
    await expect(sent.getByTestId('message-status-failed')).toHaveCount(0);
    await expect(bubble(alice.page, text)).toHaveCount(1);
    expect(await alarms(alice.page), 'nothing alarming for a restart of a second').toEqual([]);
  });

  test('one that stopped in the background is replaced once the page is back in front', async () => {
    const before: number = await agentsStarted(alice.page);
    await setInFront(alice.page, false);
    await stopAgent(alice.page);
    await setInFront(alice.page, true);
    await expect.poll((): Promise<number> => agentsStarted(alice.page), { message: 'a new agent starts', timeout: REPLACED_WITHIN_MS }).toBe(before + 1);
    await say(bob, alice, 'after the background, from Bob');
    await say(alice, bob, 'after the background, from Alice');
  });
});
