/**
 * TopBar & Navigation Chrome Integration Test (P2 + P10)
 *
 * Tests TopBar navigation elements:
 * 1. LeaderIndicator (admin ring on avatar)
 * 2. WorkspaceSwitcher renders
 * 3. Profile (Settings → Profile: open, verify fields, leave)
 * 4. The way to the first screen (workspace menu → "All workspaces and accounts")
 */

import { Page } from 'playwright';
import {
  sleep,
  createBrowser,
  createAccount,
  takeScreenshot,
  setupConsoleCapture,
  waitForWorkspaceLoaded,
  closeAnyModals,
  TestHarness,
  runTestMain,
  isHiddenWithin,
  openSettings,
  leaveSettings,
} from '../lib/index.js';
import { config } from '../lib/config.js';
import { isVisibleWithin } from '../lib/index.js';

// ============================================================================
// Types
// ============================================================================

interface TestResults {
  accountCreated: boolean;

  // TopBar elements
  leaderIndicatorVisible: boolean;
  workspaceSwitcherVisible: boolean;
  workspaceSwitcherDropdownWorks: boolean;

  // Profile modal
  profileOpens: boolean;
  profileHasDisplayName: boolean;
  profileLeaves: boolean;

  // The way to the first screen (workspace menu)
  firstScreenRowOffered: boolean;
  leavesForFirstScreen: boolean;
  sessionStillSignedIn: boolean;
}

// ============================================================================
// Test Configuration
// ============================================================================

const timestamp = Date.now();
const USERNAME = `topbar_${timestamp}`;
const PASSWORD = config.DEFAULT_PASSWORD;

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Check if leader/admin indicator is visible (amber ring on avatar)
 */
async function checkLeaderIndicator(page: Page): Promise<boolean> {
  console.log('\n=== Checking Leader Indicator ===');

  // Admin users get a ring-amber-400 on their avatar in TopBar
  const adminRing = page.locator('[data-testid="user-avatar-button"] [class*="ring-amber"], [data-testid="user-avatar-button"] .ring-2');

  const visible = await isVisibleWithin(adminRing, 3000);
  console.log(`  Admin ring visible: ${visible}`);

  if (!visible) {
    // Also check for any crown/star/shield icon near avatar
    const adminIcon = page.locator('[data-testid="user-avatar-button"] svg.lucide-shield, [data-testid="user-avatar-button"] svg.lucide-crown').first();
    const iconVisible = await isVisibleWithin(adminIcon, 2000);
    console.log(`  Admin icon visible: ${iconVisible}`);
    return iconVisible || visible;
  }

  return visible;
}

/**
 * Check if WorkspaceSwitcher renders and test dropdown
 */
async function checkWorkspaceSwitcher(page: Page): Promise<{
  visible: boolean;
  dropdownWorks: boolean;
}> {
  console.log('\n=== Checking Workspace Switcher ===');

  const results = { visible: false, dropdownWorks: false };

  // WorkspaceSwitcher shows workspace name/logo in TopBar or sidebar header
  // `workspace-name` never existed; the switcher now carries a name of its own,
  // so the union was one live selector beside one that could not match.
  const switcher = page.locator('[data-testid="workspace-switcher"]').first();
  results.visible = await isVisibleWithin(switcher, 3000);
  console.log(`  Workspace switcher (data-testid): ${results.visible}`);

  // Find the trigger button (has ChevronRight icon)
  let triggerBtn = switcher;
  if (!results.visible) {
    triggerBtn = page.locator('button:has(svg.lucide-chevron-right)').first();
    results.visible = await isVisibleWithin(triggerBtn, 3000);
    console.log(`  Workspace switcher (chevron): ${results.visible}`);
  }

  if (!results.visible) return results;

  // Test dropdown: click to open, verify "Add a workspace" item appears
  await triggerBtn.click();
  await sleep(500);

  const joinNewItem = page.locator('[role="menuitem"]:has-text("Add a workspace")').first();
  results.dropdownWorks = await isVisibleWithin(joinNewItem, 3000);
  console.log(`  Dropdown opens with "Add a workspace": ${results.dropdownWorks}`);

  // Close dropdown
  await page.keyboard.press('Escape');
  await sleep(300);

  return results;
}

/**
 * Test the profile. It was a dialog from the account menu's "Profile" row; it is
 * the Profile section of the Settings page, which the menu's "Settings" opens.
 */
async function testProfile(page: Page): Promise<{
  opens: boolean;
  hasDisplayName: boolean;
  closes: boolean;
}> {
  console.log('\n=== Testing Profile ===');

  const results = { opens: false, hasDisplayName: false, closes: false };

  try {
    const pane = await openSettings(page, 'profile');
    results.opens = new URL(page.url()).pathname === '/settings/profile';
    console.log(`  Profile opens: ${results.opens}`);

    results.hasDisplayName = await isVisibleWithin(pane.locator('#displayName'), 5000);
    console.log(`  Has display name field: ${results.hasDisplayName}`);

    // Nothing to close: the page is left by going back to where you were.
    await leaveSettings(page);
    results.closes = await isHiddenWithin(page.getByTestId('settings-page'), 5000);
    console.log(`  Leaves the profile: ${results.closes}`);
  } catch (error) {
    console.log(`  Profile: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }

  return results;
}

/**
 * Test ExitConfirmModal (cancel + confirm)
 */
/**
 * The way to the first screen: the workspace menu's "All workspaces and accounts". It was "Exit to
 * Landing" in the account menu, behind a confirmation; there is none now, because nothing is lost
 * by leaving. The session stays signed in, so its card is on the first screen, saying so.
 */
async function testLeavingForTheFirstScreen(page: Page, username: string): Promise<{
  rowOffered: boolean;
  leaves: boolean;
  sessionStillSignedIn: boolean;
}> {
  console.log('\n=== Testing the way to the first screen ===');

  const results = { rowOffered: false, leaves: false, sessionStillSignedIn: false };

  await page.getByTestId('workspace-switcher').first().click();
  const row = page.getByTestId('switcher-first-screen');
  results.rowOffered = await isVisibleWithin(row, 5000);
  console.log(`  "All workspaces and accounts" offered: ${results.rowOffered}`);
  if (!results.rowOffered) {
    await page.keyboard.press('Escape');
    return results;
  }

  await row.click();

  // The first screen, by its own buttons: no confirmation stands in between.
  results.leaves = await isVisibleWithin(page.getByTestId('sign-in-button'), 15_000);
  console.log(`  Leaves for the first screen: ${results.leaves}`);
  if (!results.leaves) return results;

  // Still signed in: this account's card is listed, and says so.
  const card = page.getByTestId(`session-button-${username}`);
  results.sessionStillSignedIn = (await isVisibleWithin(card, 20_000))
    && ((await card.textContent()) ?? '').includes('Signed in');
  console.log(`  Session still signed in: ${results.sessionStillSignedIn}`);

  return results;
}

// ============================================================================
// Main Test
// ============================================================================

async function runTest(): Promise<boolean> {
  const harness = await TestHarness.create({
    testName: 'TopBar & Navigation Chrome Test',
    reportFileName: 'TOPBAR_NAVIGATION_TEST_REPORT.json',
    metadata: { username: USERNAME },
    restartBackend: true,
  });
  const uxTracker = harness.uxTracker;

  console.log(`Username: ${USERNAME}`);
  console.log('');

  const { browser, context } = await createBrowser();

  const results: TestResults = {
    accountCreated: false,
    leaderIndicatorVisible: false,
    workspaceSwitcherVisible: false,
    workspaceSwitcherDropdownWorks: false,
    profileOpens: false,
    profileHasDisplayName: false,
    profileLeaves: false,
    firstScreenRowOffered: false,
    leavesForFirstScreen: false,
    sessionStillSignedIn: false,
  };

  try {
    const page = await context.newPage();
    setupConsoleCapture(page, 'TopBar', ['error', 'Error', 'ILM']);

    // ========== STEP 1: Create Account ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 1: Create Account');
    console.log('\u2500'.repeat(50));

    results.accountCreated = await createAccount(page, USERNAME, {
      isFirstUser: true,
      password: PASSWORD,
      uxTracker,
    });

    await takeScreenshot(page, '01_account_created');

    if (!results.accountCreated) {
      throw new Error('Account creation failed');
    }

    await sleep(3000);
    await closeAnyModals(page);
    await waitForWorkspaceLoaded(page, 30000);

    // ========== STEP 2: Check Leader Indicator ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 2: Check Leader Indicator');
    console.log('\u2500'.repeat(50));

    results.leaderIndicatorVisible = await checkLeaderIndicator(page);
    await takeScreenshot(page, '02_leader_indicator');

    // ========== STEP 3: Check Workspace Switcher ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 3: Check Workspace Switcher');
    console.log('\u2500'.repeat(50));

    const switcherResult = await checkWorkspaceSwitcher(page);
    results.workspaceSwitcherVisible = switcherResult.visible;
    results.workspaceSwitcherDropdownWorks = switcherResult.dropdownWorks;
    await takeScreenshot(page, '03_workspace_switcher');

    // ========== STEP 4: Test Profile ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 4: Test Profile');
    console.log('\u2500'.repeat(50));

    const profileResult = await testProfile(page);
    results.profileOpens = profileResult.opens;
    results.profileHasDisplayName = profileResult.hasDisplayName;
    results.profileLeaves = profileResult.closes;
    await takeScreenshot(page, '04_profile');

    // ========== STEP 5: Leave for the first screen ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 5: Leave for the first screen');
    console.log('\u2500'.repeat(50));

    const exitResult = await testLeavingForTheFirstScreen(page, USERNAME);
    results.firstScreenRowOffered = exitResult.rowOffered;
    results.leavesForFirstScreen = exitResult.leaves;
    results.sessionStillSignedIn = exitResult.sessionStillSignedIn;
    await takeScreenshot(page, '06_first_screen');

    // ========== RESULTS ==========
    console.log('\n' + '='.repeat(60));
    console.log('TEST RESULTS');
    console.log('='.repeat(60));

    // Gate on the chrome this spec exists to check. It previously passed on
    // accountCreated alone, so a TopBar & Navigation test would report PASSED with
    // the workspace switcher missing, the profile broken and the way to the
    // first screen gone — 12 results printed and discarded.
    //
    // Left ungated deliberately: leaderIndicatorVisible is a diagnostics-only
    // control, hidden from end users unless diagnostics are enabled, so its absence
    // is correct in a production build rather than a regression.
    const criticalResults = [
      results.accountCreated,
      results.workspaceSwitcherVisible,
      results.workspaceSwitcherDropdownWorks,
      results.profileOpens,
      results.profileLeaves,
      results.firstScreenRowOffered,
      results.leavesForFirstScreen,
    ];
    // Preferences dialog assertions are deliberately absent. PreferencesDialog was
    // never mounted anywhere in the app, and its only control — auto-accept P2P
    // registrations — already exists in Settings, under Privacy. It has been deleted
    // as dead, duplicated code, so asserting on it would assert a non-feature.
    const corePassed = criticalResults.every(Boolean);

    console.log('\nAccount:');
    console.log(`  Account Created:           ${results.accountCreated ? 'PASS' : 'FAIL'}`);

    console.log('\nTopBar Elements:');
    console.log(`  Leader Indicator:          ${results.leaderIndicatorVisible ? 'PASS' : 'CHECK'}`);
    console.log(`  Workspace Switcher:        ${results.workspaceSwitcherVisible ? 'PASS' : 'CHECK'}`);
    console.log(`  Switcher Dropdown:         ${results.workspaceSwitcherDropdownWorks ? 'PASS' : 'CHECK'}`);

    console.log('\nProfile:');
    console.log(`  Opens:                     ${results.profileOpens ? 'PASS' : 'CHECK'}`);
    console.log(`  Has Display Name:          ${results.profileHasDisplayName ? 'PASS' : 'CHECK'}`);
    console.log(`  Leaves:                    ${results.profileLeaves ? 'PASS' : 'CHECK'}`);


    console.log('\nThe first screen:');
    console.log(`  Row Offered:               ${results.firstScreenRowOffered ? 'PASS' : 'CHECK'}`);
    console.log(`  Leaves:                    ${results.leavesForFirstScreen ? 'PASS' : 'CHECK'}`);
    console.log(`  Still Signed In:           ${results.sessionStillSignedIn ? 'PASS' : 'CHECK'}`);

    harness.finalize(corePassed, results);
    return corePassed;

  } catch (error) {
    console.error('\nTest error:', error);
    throw error;
  } finally {
    await browser.close();
  }
}

// ============================================================================
// Entry Point
// ============================================================================

runTestMain(runTest);
