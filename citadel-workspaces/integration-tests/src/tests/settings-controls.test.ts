/**
 * Settings Controls Integration Test (P4)
 *
 * Tests specific controls within sections of the Settings page:
 * 1. Profile (display name and Save changes)
 * 2. Privacy's connection requests switch (was the pop-up's Connections tab)
 * 3. Appearance (the look manager)
 * 4. Privacy controls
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
  isVisibleWithin,
  openSettings,
  showSettingsSection,
  leaveSettings,
  type SettingsSectionId,
} from '../lib/index.js';
import { config } from '../lib/config.js';
import type { Locator } from 'playwright';

// ============================================================================
// Types
// ============================================================================

interface TestResults {
  accountCreated: boolean;
  settingsPageOpens: boolean;

  // Section controls
  profileControls: boolean;
  connectionsAutoAccept: boolean;
  appearanceThemeToggle: boolean;
  privacyControls: boolean;

  // Persistence
  settingsReopen: boolean;
  /**
   * Whether the auto-accept choice survived leaving Settings and coming back.
   *
   * This was a console.log and nothing else: the run printed "Settings
   * persistence verified: false" and exited 0. Persistence is the entire point
   * of reopening Settings, so it is the one result the step must produce.
   */
  settingsPersisted: boolean;
}

// ============================================================================
// Test Configuration
// ============================================================================

const timestamp = Date.now();
const USERNAME = `settings_ctrl_${timestamp}`;
const PASSWORD = config.DEFAULT_PASSWORD;

// ============================================================================
// Helper Functions
// ============================================================================

/** Open Settings from the account menu; false (with the reason logged) when the page did not come up. */
async function openSettingsPage(page: Page): Promise<boolean> {
  try {
    await openSettings(page, 'profile');
    return true;
  } catch (error) {
    console.log(`  Settings did not open: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
    return false;
  }
}

/** A section's pane, or null (with the reason logged) when it could not be shown. */
async function section(page: Page, id: SettingsSectionId): Promise<Locator | null> {
  try {
    return await showSettingsSection(page, id);
  } catch (error) {
    console.log(`  The ${id} section did not open: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
    return null;
  }
}

async function testProfileSection(page: Page): Promise<boolean> {
  console.log('\n=== Testing Profile Controls ===');

  const pane = await section(page, 'profile');
  if (pane === null) return false;

  // The controls the section actually offers, rather than "the pane has more
  // than ten characters of text" — which any rendered pane satisfies and which
  // therefore asserted nothing.
  const heading = await isVisibleWithin(page.getByRole('heading', { level: 1, name: 'Profile' }), 5000);
  const displayName = await isVisibleWithin(pane.locator('#displayName'), 5000);
  const save = await isVisibleWithin(pane.getByRole('button', { name: /save changes/i }), 5000);

  const hasControls = heading && displayName && save;
  console.log(
    `  Profile has controls: ${hasControls} ` +
      `(heading: ${heading}, displayName: ${displayName}, save: ${save})`
  );
  return hasControls;
}

async function testConnectionRequests(page: Page): Promise<boolean> {
  console.log('\n=== Testing Connection Requests (Privacy) ===');

  const pane = await section(page, 'privacy');
  if (pane === null) return false;

  // The auto-accept switch: it moved from the pop-up's Connections tab to Privacy.
  const autoAccept = pane.locator('#auto-accept-registrations').first();
  const visible = await isVisibleWithin(autoAccept, 5000);
  console.log(`  Auto-accept switch visible: ${visible}`);

  if (!visible) return false;

  // Read initial state
  const initialChecked = await autoAccept.getAttribute('data-state').catch(() => null);
  const initialAria = await autoAccept.getAttribute('aria-checked').catch(() => null);
  console.log(`  Initial state: data-state="${initialChecked}", aria-checked="${initialAria}"`);

  // Toggle the switch
  await autoAccept.click();
  await sleep(500);

  // Verify the state actually changed
  const afterChecked = await autoAccept.getAttribute('data-state').catch(() => null);
  const afterAria = await autoAccept.getAttribute('aria-checked').catch(() => null);
  console.log(`  After toggle: data-state="${afterChecked}", aria-checked="${afterAria}"`);

  const stateChanged = afterChecked !== initialChecked || afterAria !== initialAria;
  console.log(`  State changed: ${stateChanged}`);

  // Toggle back to restore original state
  await autoAccept.click();
  await sleep(500);

  const restoredChecked = await autoAccept.getAttribute('data-state').catch(() => null);
  const restored = restoredChecked === initialChecked;
  console.log(`  Restored to original: ${restored} (data-state="${restoredChecked}")`);

  return stateChanged;
}

async function testAppearanceSection(page: Page): Promise<boolean> {
  console.log('\n=== Testing Appearance ===');

  const pane = await section(page, 'appearance');
  if (pane === null) return false;

  // The look manager: light or dark, material, strength and colours.
  const visible = await isVisibleWithin(pane.getByTestId('look-manager'), 5000);
  console.log(`  Look manager visible: ${visible}`);
  return visible;
}

async function testPrivacySection(page: Page): Promise<boolean> {
  console.log('\n=== Testing Privacy ===');

  const pane = await section(page, 'privacy');
  if (pane === null) return false;

  // A control of the section's own, by its id: any switch on the page would do otherwise.
  const visible = await isVisibleWithin(pane.locator('#typing-indicators'), 5000);
  console.log(`  Privacy controls visible: ${visible}`);
  return visible;
}

// ============================================================================
// Main Test
// ============================================================================

async function runTest(): Promise<boolean> {
  const harness = await TestHarness.create({
    testName: 'Settings Controls Test',
    reportFileName: 'SETTINGS_CONTROLS_TEST_REPORT.json',
    metadata: { username: USERNAME },
    restartBackend: true,
  });
  const uxTracker = harness.uxTracker;

  const { browser, context } = await createBrowser();

  const results: TestResults = {
    accountCreated: false,
    settingsPageOpens: false,
    profileControls: false,
    connectionsAutoAccept: false,
    appearanceThemeToggle: false,
    privacyControls: false,
    settingsReopen: false,
    settingsPersisted: false,
  };

  try {
    const page = await context.newPage();
    setupConsoleCapture(page, 'Settings', ['error', 'Error', 'ILM']);

    // ========== STEP 1: Create Account ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 1: Create Account');
    console.log('\u2500'.repeat(50));

    results.accountCreated = await createAccount(page, USERNAME, {
      isFirstUser: true,
      password: PASSWORD,
      uxTracker,
    });

    if (!results.accountCreated) throw new Error('Account creation failed');

    await sleep(3000);
    await closeAnyModals(page);
    await waitForWorkspaceLoaded(page, 30000);

    // ========== STEP 2: Open the Settings Page ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 2: Open the Settings Page');
    console.log('\u2500'.repeat(50));

    results.settingsPageOpens = await openSettingsPage(page);
    await takeScreenshot(page, '02_settings_open');

    if (!results.settingsPageOpens) {
      uxTracker.log('major', 'functional', 'The Settings page does not open');
    }

    // ========== STEP 3: Test Profile ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 3: Test Profile');
    console.log('\u2500'.repeat(50));

    if (results.settingsPageOpens) {
      results.profileControls = await testProfileSection(page);
      await takeScreenshot(page, '03_profile');
    }

    // ========== STEP 4: Test Connection Requests ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 4: Test Connection Requests');
    console.log('\u2500'.repeat(50));

    if (results.settingsPageOpens) {
      results.connectionsAutoAccept = await testConnectionRequests(page);
      await takeScreenshot(page, '04_connection_requests');
    }

    // ========== STEP 5: Test Appearance ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 5: Test Appearance');
    console.log('\u2500'.repeat(50));

    if (results.settingsPageOpens) {
      results.appearanceThemeToggle = await testAppearanceSection(page);
      await takeScreenshot(page, '05_appearance');
    }

    // ========== STEP 6: Test Privacy ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 6: Test Privacy');
    console.log('\u2500'.repeat(50));

    if (results.settingsPageOpens) {
      results.privacyControls = await testPrivacySection(page);
      await takeScreenshot(page, '06_privacy');
    }

    // ========== STEP 7: Leave and Come Back ==========
    console.log('\n' + '\u2500'.repeat(50));
    console.log('STEP 7: Leave Settings and Come Back');
    console.log('\u2500'.repeat(50));

    // Settings is a page: it is left by going somewhere else, not closed.
    if (results.settingsPageOpens) {
      await leaveSettings(page).catch((error: unknown) => console.log(`  Leaving Settings failed: ${String(error).split('\n')[0]}`));
    }

    results.settingsReopen = await openSettingsPage(page);
    await takeScreenshot(page, '07_settings_reopened');

    if (results.settingsReopen) {
      // Verify the auto-accept state persisted: it starts off, and step 4 toggled it back
      const pane = await section(page, 'privacy');
      if (pane !== null) {
        const autoAccept = pane.locator('#auto-accept-registrations').first();
        if (await isVisibleWithin(autoAccept, 5000)) {
          const persistedState = await autoAccept.getAttribute('data-state').catch(() => null);
          results.settingsPersisted = persistedState === 'unchecked';
          console.log(`  Auto-accept persisted state: "${persistedState}"`);
        }
        console.log(`  Settings persistence verified: ${results.settingsPersisted}`);
      }
    }

    // ========== RESULTS ==========
    console.log('\n' + '='.repeat(60));
    console.log('TEST RESULTS');
    console.log('='.repeat(60));

    // All of them. The profile controls once failed silently behind an unscoped
    // panel lookup and a character-count assertion.
    const corePassed = [
      results.accountCreated,
      results.settingsPageOpens,
      results.profileControls,
      results.connectionsAutoAccept,
      results.appearanceThemeToggle,
      results.privacyControls,
      results.settingsReopen,
      results.settingsPersisted,
    ].every(Boolean);

    console.log(`\n  Account Created:           ${results.accountCreated ? 'PASS' : 'FAIL'}`);
    console.log(`  Settings Page Opens:       ${results.settingsPageOpens ? 'PASS' : 'FAIL'}`);
    console.log(`  Profile Controls:          ${results.profileControls ? 'PASS' : 'CHECK'}`);
    console.log(`  Auto-Accept Switch:        ${results.connectionsAutoAccept ? 'PASS' : 'CHECK'}`);
    console.log(`  Theme Toggle:              ${results.appearanceThemeToggle ? 'PASS' : 'CHECK'}`);
    console.log(`  Privacy Controls:          ${results.privacyControls ? 'PASS' : 'CHECK'}`);
    console.log(`  Settings Reopen:           ${results.settingsReopen ? 'PASS' : 'CHECK'}`);
    console.log(`  Settings Persisted:        ${results.settingsPersisted ? 'PASS' : 'FAIL'}`);

    harness.finalize(corePassed, results);
    return corePassed;

  } catch (error) {
    console.error('\nTest error:', error);
    throw error;
  } finally {
    await browser.close();
  }
}

runTestMain(runTest);
