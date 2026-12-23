/**
 * The "What's new" slideshow, live: the one spec that sees it.
 *
 * Every other spec's contexts answer it with Skip the moment it mounts (lib/test-context.ts), so
 * none of them can tell whether it still opens. This one opens its contexts with
 * openContextShowingNewFeatures and checks what a person would see:
 *
 *   1. A new account is shown it once, soon after reaching the workspace: one slideshow, not two.
 *   2. The volunteer switch on its slide turns on, and Finish closes it.
 *   3. It does not come back: not on a reload, not in a second window of the same browser, each
 *      watched for twice as long as it took to appear in step 1 (at least 15s).
 *   4. A second account, in another browser, is shown it too, and Skip closes it.
 *
 * Whether it opens is the workspace server's decision (kernel/new_features.rs), made once per
 * account; the slides and their order are component-tested (src/components/new-features).
 */
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import {
  createBrowser, createAccount, takeScreenshot, setupConsoleCapture, TestHarness, runTestMain, isVisibleWithin, isHiddenWithin,
} from '../lib/index.js';
import { config } from '../lib/config.js';
import { pressSessionChip, showsWorkspaceOf } from '../lib/multi-window.js';
import { openContextShowingNewFeatures } from '../lib/test-context.js';

const stamp: number = Date.now();
const FIRST: string = `nfone_${stamp}`;
const SECOND: string = `nftwo_${stamp}`;
const PASSWORD: string = config.DEFAULT_PASSWORD;
/** How long after sign-up the slideshow may take to open: it waits for the first-run steps before it. */
const APPEAR_WITHIN_MS: number = 120_000;
/** How long a press may take to close it. */
const CLOSE_WITHIN_MS: number = 10_000;
/** The least time a window is watched for a slideshow that must not come back. */
const MIN_WATCH_MS: number = 15_000;
/** The most slides the walk to the volunteer switch and to Finish may turn. */
const MAX_SLIDES: number = 10;

interface Results {
  firstShown: boolean;
  shownOnce: boolean;
  volunteerTurnsOn: boolean;
  finishCloses: boolean;
  notAfterReload: boolean;
  notInSecondWindow: boolean;
  secondAccountShown: boolean;
  skipCloses: boolean;
}

const slideshow = (page: Page): Locator => page.getByTestId('new-features-modal');

/** A browser whose only context leaves the slideshow up. */
async function showingBrowser(): Promise<{ browser: Browser; context: BrowserContext }> {
  const { browser, context: answered } = await createBrowser();
  await answered.close();
  return { browser, context: await openContextShowingNewFeatures(browser, { storageState: undefined }) };
}

/** Registers `username` in a new page of `context` and waits for the slideshow; its time to appear, or null. */
async function signUpAndWait(context: BrowserContext, username: string, harness: TestHarness): Promise<{ page: Page; appearedMs: number | null }> {
  const page: Page = await context.newPage();
  setupConsoleCapture(page, username, ['error', 'new-features']);
  const started: number = Date.now();
  // Armed before registration: account creation sweeps dialogs, and one already open would be closed.
  const appeared: Promise<boolean> = isVisibleWithin(slideshow(page), APPEAR_WITHIN_MS);
  if (!(await createAccount(page, username, { isFirstUser: false, password: PASSWORD, uxTracker: harness.uxTracker }))) {
    throw new Error(`${username} could not be registered`);
  }
  return { page, appearedMs: (await appeared) ? Date.now() - started : null };
}

/** Turns slides forward until `until` is visible or the last slide is reached. */
async function turnUntil(page: Page, until: Locator): Promise<boolean> {
  const primary: Locator = slideshow(page).getByTestId('slideshow-primary');
  for (let turned = 0; turned < MAX_SLIDES; turned++) {
    if (await until.isVisible()) return true;
    if ((await primary.getAttribute('data-action')) === 'finish') return until.isVisible();
    await primary.click();
  }
  return false;
}

/** Watches `page` for `watchMs`: true when the slideshow never opened. */
async function staysAway(page: Page, watchMs: number, label: string): Promise<boolean> {
  const came: boolean = await isVisibleWithin(slideshow(page), watchMs);
  console.log(`  ${label}: ${came ? 'the slideshow opened again' : `no slideshow in ${watchMs}ms`}`);
  return !came;
}

async function runTest(): Promise<boolean> {
  const harness: TestHarness = await TestHarness.create({
    testName: "What's New Slideshow", reportFileName: 'NEW_FEATURES_TEST_REPORT.json',
    metadata: { first: FIRST, second: SECOND }, restartBackend: false,
  });
  const here = await showingBrowser();
  const elsewhere = await showingBrowser();
  const r: Results = {
    firstShown: false, shownOnce: false, volunteerTurnsOn: false, finishCloses: false,
    notAfterReload: false, notInSecondWindow: false, secondAccountShown: false, skipCloses: false,
  };
  try {
    const { page, appearedMs } = await signUpAndWait(here.context, FIRST, harness);
    r.firstShown = appearedMs !== null;
    if (appearedMs === null) throw new Error(`no slideshow within ${APPEAR_WITHIN_MS}ms of ${FIRST}'s sign-up`);
    console.log(`  ${FIRST}: the slideshow opened ${appearedMs}ms after sign-up began`);
    r.shownOnce = (await slideshow(page).count()) === 1;
    await takeScreenshot(page, '01_shown_after_sign_up');

    const toggle: Locator = slideshow(page).getByTestId('volunteer-invite-switch');
    if (await turnUntil(page, toggle)) {
      await toggle.click();
      r.volunteerTurnsOn = await isVisibleWithin(slideshow(page).locator('[data-testid="volunteer-invite-switch"][aria-checked="true"]'), CLOSE_WITHIN_MS);
    }
    await takeScreenshot(page, '02_volunteer_switch');
    await turnUntil(page, slideshow(page).locator('[data-testid="slideshow-primary"][data-action="finish"]'));
    await slideshow(page).getByTestId('slideshow-primary').click();
    r.finishCloses = await isHiddenWithin(slideshow(page), CLOSE_WITHIN_MS);

    const watchMs: number = Math.max(MIN_WATCH_MS, 2 * appearedMs);
    await page.reload({ waitUntil: 'commit' });
    r.notAfterReload = (await showsWorkspaceOf(page, FIRST, 60_000)) && (await staysAway(page, watchMs, 'after a reload'));

    const window2: Page = await here.context.newPage();
    await window2.bringToFront();
    r.notInSecondWindow = (await pressSessionChip(window2, FIRST)) && (await showsWorkspaceOf(window2, FIRST, 60_000))
      && (await staysAway(window2, watchMs, 'in a second window'));
    await takeScreenshot(window2, '03_second_window');

    const other = await signUpAndWait(elsewhere.context, SECOND, harness);
    r.secondAccountShown = other.appearedMs !== null;
    if (r.secondAccountShown) {
      await slideshow(other.page).getByTestId('slideshow-skip').click();
      r.skipCloses = await isHiddenWithin(slideshow(other.page), CLOSE_WITHIN_MS);
    }
    await takeScreenshot(other.page, '04_second_account_skipped');

    const passed: boolean = Object.values(r).every(Boolean);
    for (const [name, ok] of Object.entries(r)) console.log(`  ${name.padEnd(20)} ${ok ? 'PASS' : 'FAIL'}`);
    harness.finalize(passed, r);
    return passed;
  } finally {
    await elsewhere.browser.close();
    await here.browser.close();
  }
}

runTestMain(runTest);
