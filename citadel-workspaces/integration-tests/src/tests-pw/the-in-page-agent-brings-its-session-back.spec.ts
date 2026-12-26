/**
 * The in-page agent ends with the page, and with a crash. Either way the next one signs the
 * person's session in again by itself, a moment after it starts answering.
 *
 * Found on the released app: the page asked for its session in that moment, took "no sessions" as
 * final, and every reload landed on /connect with the person still signed in (8 of 8, Chromium and
 * WebKit). After a crash the chat stayed refused until the page was reloaded.
 */
import { expect, type Page } from '@playwright/test';
import { agentsStarted, crashAgent, signUpBeside, signUpWithInPageAgent, startTlsEdge, type InPageUser, type TlsEdge } from '../lib/in-page-agent.js';
import { openConversation, sendMessage, verifyMessageReceived, waitForWorkspaceLoaded } from '../lib/index.js';
import { openChatFromMemberList } from './messaging-trust-helpers.js';
import { recordRestore, type RestoreRecorder } from '../lib/session-restore-diagnostics.js';
import { test } from '../fixtures/answered-test.js';

/** Longer than the page's own wait for its session (KEPT_SESSION_RETRY), so a give-up is seen as one. */
const BACK_WITHIN_MS: number = 40_000;

const place = (page: Page): string => { const url: URL = new URL(page.url()); return url.pathname + url.search; };

/** Reloads, and answers every place the page went to until `settled`. */
async function reload(page: Page, settled: () => Promise<void>): Promise<string[]> {
  const places: string[] = [];
  const note = (): void => { places.push(place(page)); };
  page.on('framenavigated', note);
  await page.reload({ waitUntil: 'commit' });
  await settled();
  page.off('framenavigated', note);
  return [...new Set(places)];
}

async function say(from: InPageUser, to: InPageUser, text: string): Promise<void> {
  expect(await sendMessage(from.page, from.username, text), `${from.username} sends "${text}"`).toBe(true);
  expect(await verifyMessageReceived(to.page, to.username, text, 60_000), `${to.username} receives "${text}"`).toBe(true);
}

test.describe('with no installed agent', () => {
  test.setTimeout(420_000);
  let edge: TlsEdge;
  let alice: InPageUser;
  let bob: InPageUser;
  let restore: (RestoreRecorder & { add(label: string, page: Page): void }) | undefined;

  test.beforeAll(async () => { edge = await startTlsEdge(); });
  test.afterAll(() => edge?.close());

  test.beforeEach(async () => {
    alice = await signUpWithInPageAgent('alice', edge);
    bob = await signUpWithInPageAgent('bob', edge);
    restore = recordRestore([['alice', alice.page], ['bob', bob.page]]);
    await openChatFromMemberList(alice.page, bob.username);
    expect(await openConversation(bob.page, bob.username, alice.username), 'Bob opens the chat').toBe(true);
    await say(alice, bob, 'before, from Alice');
    await say(bob, alice, 'before, from Bob');
  });

  test.afterEach(async () => {
    // On a failure: every toast on screen and what the agent said about bringing each session back.
    if (test.info().status !== test.info().expectedStatus) await restore?.print();
    await alice?.browser.close();
    await bob?.browser.close();
  });

  test('a reload puts the person back exactly where they were', async () => {
    const chat: string = place(alice.page);
    const back = async (): Promise<void> => {
      expect(await waitForWorkspaceLoaded(alice.page, BACK_WITHIN_MS), 'the workspace opens again').toBe(true);
      await expect(alice.page.getByTestId('p2p-chat')).toBeVisible({ timeout: BACK_WITHIN_MS });
    };
    expect(await reload(alice.page, back), 'never anywhere else, the sign-in included').toEqual([chat]);
    await say(alice, bob, 'after a reload, from Alice');
    await say(bob, alice, 'after a reload, from Bob');
  });

  test('after a crash the open chat carries on, with nobody touching anything', async () => {
    const chat: string = place(alice.page);
    const before: number = await agentsStarted(alice.page);
    await crashAgent(alice.page);
    await expect.poll((): Promise<number> => agentsStarted(alice.page), { message: 'a new agent starts' }).toBe(before + 1);
    // Bob first: his message needs Alice's peer connection reopened, which nothing she does asks for.
    await say(bob, alice, 'after a crash, from Bob');
    await say(alice, bob, 'after a crash, from Alice');
    expect(place(alice.page)).toBe(chat);
    await expect(alice.page.getByText('Signed out')).toHaveCount(0);
  });

  // One tab runs the agent for every tab of the browser, so its crash takes their sessions with it.
  test('after a crash in another tab, a tab with its own account carries on too', async () => {
    const carol: InPageUser = await signUpBeside(alice, 'carol');
    restore?.add('carol', carol.page);
    expect(await agentsStarted(carol.page), 'the second tab uses the first one\'s agent').toBe(0);
    await openChatFromMemberList(carol.page, bob.username);
    expect(await openConversation(bob.page, bob.username, carol.username), 'Bob opens the chat with Carol').toBe(true);
    await say(carol, bob, 'before, from Carol');

    await crashAgent(alice.page);
    await say(bob, carol, 'after a crash, to Carol');
    await say(carol, bob, 'after a crash, from Carol');
  });
});
