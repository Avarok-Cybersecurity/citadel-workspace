/**
 * Settings Page Integration Test
 *
 * Settings is a page in the workspace shell (/settings/<section>), not a pop-up.
 * 1. Open Settings via the TopBar user dropdown
 * 2. Verify the page: it is at /settings/profile, titled by its section, with the list of sections
 * 3. Go to each of "You"'s sections from the list (Profile, Appearance, Notifications, Privacy,
 *    Sign-in and devices, Advanced)
 * 4. Verify each section renders something
 * 5. Leave Settings (there is nothing to close: leaving is navigating)
 *
 * The file keeps its name: package.json's test:settings runs it by name.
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
  showSettingsSection,
  settingsNavRow,
  leaveSettings,
  type SettingsSectionId,
} from '../lib/index.js';
import { config } from '../lib/config.js';

// ============================================================================
// Types
// ============================================================================

interface TestResults {
  // Account creation
  accountCreated: boolean;

  // Opening settings
  userDropdownOpens: boolean;
  settingsMenuItemVisible: boolean;
  pageOpens: boolean;

  // Page structure
  titleVisible: boolean;
  noDialog: boolean;
  listVisible: boolean;

  // Each section is reached from the list
  profileSectionWorks: boolean;
  appearanceSectionWorks: boolean;
  notificationsSectionWorks: boolean;
  privacySectionWorks: boolean;
  securitySectionWorks: boolean;
  advancedSectionWorks: boolean;

  // Section content
  profileSectionHasContent: boolean;
  appearanceSectionHasContent: boolean;
  notificationsSectionHasContent: boolean;
  privacySectionHasContent: boolean;
  securitySectionHasContent: boolean;
  advancedSectionHasContent: boolean;

  // Leaving
  leavesSettings: boolean;
}

// ============================================================================
// Test Configuration
// ============================================================================

const timestamp = Date.now();
const USERNAME = `settings_${timestamp}`;
const PASSWORD = config.DEFAULT_PASSWORD;

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Open the user dropdown menu in TopBar
 */
async function openUserDropdown(page: Page): Promise<boolean> {
  console.log('\n=== Opening User Dropdown ===');

  try {
    // Find the user avatar button using data-testid (most reliable)
    const avatarButton = page.locator('[data-testid="user-avatar-button"]');

    if (await isVisibleWithin(avatarButton, 5000)) {
      console.log('  Found avatar button via data-testid');
      await avatarButton.click();
      await sleep(500);

      // Check if dropdown opened
      const dropdownContent = page.locator('[role="menu"]');
      const opened = await isVisibleWithin(dropdownContent, 3000);
      console.log(`  Dropdown opened: ${opened}`);
      return opened;
    }

    // Alternative: try finding by button containing Avatar
    const altButton = page.locator('button:has([class*="Avatar"])').first();
    if (await isVisibleWithin(altButton, 3000)) {
      console.log('  Found avatar button via class selector');
      await altButton.click();
      await sleep(500);
      const dropdownContent = page.locator('[role="menu"]');
      const opened = await isVisibleWithin(dropdownContent, 3000);
      console.log(`  Dropdown opened (alt): ${opened}`);
      return opened;
    }

    console.log('  User dropdown trigger not found');
    return false;
  } catch (error) {
    console.error('  Error opening user dropdown:', error);
    return false;
  }
}

/**
 * Click the Settings menu item, which goes to the page at its first section.
 */
async function clickSettingsMenuItem(page: Page): Promise<boolean> {
  console.log('\n=== Clicking Settings Menu Item ===');

  try {
    const settingsItem = page.getByTestId('account-menu-settings');
    if (!(await isVisibleWithin(settingsItem, 3000))) {
      console.log('  Settings menu item not found');
      return false;
    }

    await settingsItem.click();

    const opened = await isVisibleWithin(page.getByTestId('settings-page'), 10_000);
    console.log(`  Settings page opened: ${opened} (${new URL(page.url()).pathname})`);
    return opened && new URL(page.url()).pathname === '/settings/profile';
  } catch (error) {
    console.error('  Error clicking settings:', error);
    return false;
  }
}

/** "You"'s sections, in the list's order, with the name each row carries. */
const OWN_SECTIONS: readonly { id: SettingsSectionId; name: string }[] = [
  { id: 'profile', name: 'Profile' },
  { id: 'appearance', name: 'Appearance' },
  { id: 'notifications', name: 'Notifications' },
  { id: 'privacy', name: 'Privacy' },
  { id: 'security', name: 'Sign-in and devices' },
  { id: 'advanced', name: 'Advanced' },
];

/**
 * Verify the page's structure: a heading that names the open section, the list
 * of sections with every name whole, and no dialog.
 */
async function verifyPageStructure(page: Page): Promise<{
  title: boolean;
  noDialog: boolean;
  list: boolean;
}> {
  console.log('\n=== Verifying Page Structure ===');

  const title = page.locator('#settings-section-title');
  const titleVisible = await isVisibleWithin(title, 3000);
  const titleText = titleVisible ? ((await title.textContent()) ?? '').trim() : '';
  console.log(`  Title: "${titleText}"`);

  const noDialog = (await page.locator('[role="dialog"]').count()) === 0;
  console.log(`  No dialog: ${noDialog}`);

  // Every row carries its section's whole name. Read from the DOM rather than
  // by visibility: below 768px the list is replaced by the open section.
  const names: string[] = [];
  for (const section of OWN_SECTIONS) {
    names.push(((await settingsNavRow(page, section.id).textContent()) ?? '').trim());
  }
  const list = OWN_SECTIONS.every((section, i) => names[i] === section.name);
  console.log(`  List: ${names.join(', ')}`);

  return { title: titleVisible && titleText === 'Profile', noDialog, list };
}

/**
 * Go to a section from the list and report whether it opened and drew anything.
 * "Opened" is the pane carrying the section's id and the address naming it.
 */
async function openSection(page: Page, section: { id: SettingsSectionId; name: string }): Promise<{ works: boolean; hasContent: boolean }> {
  try {
    const pane = await showSettingsSection(page, section.id);
    const works = new URL(page.url()).pathname === `/settings/${section.id}`
      && ((await page.locator('#settings-section-title').textContent()) ?? '').trim() === section.name;
    // Something to act on or read beyond the heading and its sentence.
    const hasContent = await isVisibleWithin(pane.locator('button, input, [role="switch"], [role="radio"], h2').first(), 5000);
    console.log(`  ${section.name}: opened=${works} content=${hasContent}`);
    return { works, hasContent };
  } catch (error) {
    console.log(`  ${section.name}: did not open (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`);
    return { works: false, hasContent: false };
  }
}

/**
 * Leave Settings. There is no close control: the page is left by going
 * back to where you were.
 */
async function leaveSettingsPage(page: Page): Promise<boolean> {
  console.log('\n=== Leaving Settings ===');

  try {
    // Confirm the page is actually OPEN first: "it is gone" is true of a page
    // that was never there.
    if (!(await isVisibleWithin(page.getByTestId('settings-page'), 5000))) {
      console.log('  Settings was not open - nothing to leave');
      return false;
    }
    await leaveSettings(page);
    const left = !new URL(page.url()).pathname.startsWith('/settings');
    console.log(`  Left Settings: ${left}`);
    return left;
  } catch (error) {
    console.error('  Error leaving settings:', error);
    return false;
  }
}

// ============================================================================
// Main Test
// ============================================================================

async function runTest(): Promise<boolean> {
  const harness = await TestHarness.create({
    testName: 'Settings Page Test',
    reportFileName: 'SETTINGS_MODAL_TEST_REPORT.json',
    metadata: { username: USERNAME },
    restartBackend: true,
  });
  const uxTracker = harness.uxTracker;

  console.log(`Username: ${USERNAME}`);
  console.log('');

  // Setup browser
  const { browser, context } = await createBrowser();

  const results: TestResults = {
    accountCreated: false,
    userDropdownOpens: false,
    settingsMenuItemVisible: false,
    pageOpens: false,
    titleVisible: false,
    noDialog: false,
    listVisible: false,
    profileSectionWorks: false,
    appearanceSectionWorks: false,
    notificationsSectionWorks: false,
    privacySectionWorks: false,
    securitySectionWorks: false,
    advancedSectionWorks: false,
    profileSectionHasContent: false,
    appearanceSectionHasContent: false,
    notificationsSectionHasContent: false,
    privacySectionHasContent: false,
    securitySectionHasContent: false,
    advancedSectionHasContent: false,
    leavesSettings: false,
  };

  try {
    // ========== STEP 1: Create Account ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 1: Create Account');
    console.log('─'.repeat(50));

    const page = await context.newPage();
    setupConsoleCapture(page, 'Settings', ['error', 'Error', 'Settings', 'settings', 'ILM']);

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

    // Close any modals and wait for workspace to load
    await closeAnyModals(page);
    await waitForWorkspaceLoaded(page, 30000);

    // ========== STEP 2: Open User Dropdown ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 2: Open User Dropdown');
    console.log('─'.repeat(50));

    results.userDropdownOpens = await openUserDropdown(page);
    await takeScreenshot(page, '02_dropdown_open');

    if (!results.userDropdownOpens) {
      console.log('  WARNING: Could not open user dropdown');
      uxTracker.log('major', 'functional', 'User dropdown does not open');
    }

    // ========== STEP 3: Check Settings Menu Item ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 3: Check Settings Menu Item');
    console.log('─'.repeat(50));

    if (results.userDropdownOpens) {
      const settingsItem = page.getByTestId('account-menu-settings');
      results.settingsMenuItemVisible = await isVisibleWithin(settingsItem, 3000);
      console.log(`  Settings menu item visible: ${results.settingsMenuItemVisible}`);
      await takeScreenshot(page, '03_settings_menu_item');
    }

    // ========== STEP 4: Open the Settings Page ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 4: Open the Settings Page');
    console.log('─'.repeat(50));

    if (results.settingsMenuItemVisible) {
      results.pageOpens = await clickSettingsMenuItem(page);
      await takeScreenshot(page, '04_settings_page_open');
    }

    // ========== STEP 5: Verify Page Structure ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 5: Verify Page Structure');
    console.log('─'.repeat(50));

    if (results.pageOpens) {
      const structure = await verifyPageStructure(page);
      results.titleVisible = structure.title;
      results.noDialog = structure.noDialog;
      results.listVisible = structure.list;

      await takeScreenshot(page, '05_page_structure');
    }

    // ========== STEP 6: Go To Each Section ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 6: Go To Each Section');
    console.log('─'.repeat(50));

    if (results.listVisible) {
      console.log('\n=== Going To Each Section ===');
      const opened: Record<string, { works: boolean; hasContent: boolean }> = {};
      for (const section of OWN_SECTIONS) opened[section.id] = await openSection(page, section);

      results.profileSectionWorks = opened.profile.works;
      results.appearanceSectionWorks = opened.appearance.works;
      results.notificationsSectionWorks = opened.notifications.works;
      results.privacySectionWorks = opened.privacy.works;
      results.securitySectionWorks = opened.security.works;
      results.advancedSectionWorks = opened.advanced.works;

      results.profileSectionHasContent = opened.profile.hasContent;
      results.appearanceSectionHasContent = opened.appearance.hasContent;
      results.notificationsSectionHasContent = opened.notifications.hasContent;
      results.privacySectionHasContent = opened.privacy.hasContent;
      results.securitySectionHasContent = opened.security.hasContent;
      results.advancedSectionHasContent = opened.advanced.hasContent;

      await takeScreenshot(page, '06_sections_tested');
    }

    // ========== STEP 7: Leave Settings ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 7: Leave Settings');
    console.log('─'.repeat(50));

    if (results.pageOpens) {
      results.leavesSettings = await leaveSettingsPage(page);
      await takeScreenshot(page, '07_left_settings');
    }

    // Final screenshot
    await takeScreenshot(page, 'FINAL_settings_page');

    // ========== RESULTS ==========
    console.log('\n' + '='.repeat(60));
    console.log('TEST RESULTS');
    console.log('='.repeat(60));

    // Gate on what this spec is FOR. It once passed on
    // `accountCreated && userDropdownOpens` alone, so a Settings test would
    // report PASSED with Settings broken and every section dead.
    //
    // Section *content* is deliberately not gated: some sections draw
    // conditionally on permissions and on the agent, so "has content" is
    // informational. Whether each section is reachable is not.
    const criticalResults = [
      results.accountCreated,
      results.userDropdownOpens,
      results.settingsMenuItemVisible,
      results.pageOpens,
      results.titleVisible,
      results.noDialog,
      results.listVisible,
      results.profileSectionWorks,
      results.appearanceSectionWorks,
      results.notificationsSectionWorks,
      results.privacySectionWorks,
      results.securitySectionWorks,
      results.advancedSectionWorks,
      results.leavesSettings,
    ];
    const corePassed = criticalResults.every(Boolean);

    console.log('\nAccount Creation:');
    console.log(`  Account Created:          ${results.accountCreated ? 'PASS' : 'FAIL'}`);

    console.log('\nOpening Settings:');
    console.log(`  User Dropdown Opens:      ${results.userDropdownOpens ? 'PASS' : 'FAIL'}`);
    console.log(`  Settings Menu Item:       ${results.settingsMenuItemVisible ? 'PASS' : 'CHECK'}`);
    console.log(`  Page Opens:               ${results.pageOpens ? 'PASS' : 'CHECK'}`);

    console.log('\nPage Structure:');
    console.log(`  Title Names The Section:  ${results.titleVisible ? 'PASS' : 'CHECK'}`);
    console.log(`  No Dialog:                ${results.noDialog ? 'PASS' : 'CHECK'}`);
    console.log(`  List Of Sections:         ${results.listVisible ? 'PASS' : 'CHECK'}`);

    console.log('\nSections:');
    console.log(`  Profile:                  ${results.profileSectionWorks ? 'PASS' : 'CHECK'}`);
    console.log(`  Appearance:               ${results.appearanceSectionWorks ? 'PASS' : 'CHECK'}`);
    console.log(`  Notifications:            ${results.notificationsSectionWorks ? 'PASS' : 'CHECK'}`);
    console.log(`  Privacy:                  ${results.privacySectionWorks ? 'PASS' : 'CHECK'}`);
    console.log(`  Sign-in and devices:      ${results.securitySectionWorks ? 'PASS' : 'CHECK'}`);
    console.log(`  Advanced:                 ${results.advancedSectionWorks ? 'PASS' : 'CHECK'}`);

    console.log('\nSection Content:');
    console.log(`  Profile Has Content:      ${results.profileSectionHasContent ? 'PASS' : 'CHECK'}`);
    console.log(`  Appearance Has Content:   ${results.appearanceSectionHasContent ? 'PASS' : 'CHECK'}`);
    console.log(`  Notifications Has Content:${results.notificationsSectionHasContent ? 'PASS' : 'CHECK'}`);
    console.log(`  Privacy Has Content:      ${results.privacySectionHasContent ? 'PASS' : 'CHECK'}`);
    console.log(`  Security Has Content:     ${results.securitySectionHasContent ? 'PASS' : 'CHECK'}`);
    console.log(`  Advanced Has Content:     ${results.advancedSectionHasContent ? 'PASS' : 'CHECK'}`);

    console.log('\nLeaving:');
    console.log(`  Leaves Settings:          ${results.leavesSettings ? 'PASS' : 'CHECK'}`);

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
