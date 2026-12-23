/**
 * Permissions System Test
 *
 * Tests the permission-aware UI system:
 * 1. Verify the Settings page lists "You"'s six sections, and that your own permissions are
 *    under Profile ("Your role and permissions"; they were the pop-up's Perms tab)
 * 2. Verify they show the nested accordion structure (Workspace → Offices → Rooms)
 * 3. Verify permission status indicators (Allowed/Denied with correct icons)
 * 4. Verify Edit button styling when permission is denied (disabled state)
 * 5. Verify tooltip appears on hover over disabled elements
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
  openSettings,
  settingsNavRow,
  settingsSection,
  leaveSettings,
} from '../lib/index.js';
import { openSpaceMenu } from '../lib/space-menu.js';
import { config } from '../lib/config.js';
import { isVisibleWithin } from '../lib/index.js';
import { skipNewFeaturesWhenShown, skipSlideshow } from '../lib/new-features.js';

// ============================================================================
// Types
// ============================================================================

interface TestResults {
  // Test 1: Settings page
  settingsPageOpens: boolean;
  ownSectionsExist: boolean;
  permissionsUnderProfile: boolean;

  // Test 2: Accordion Structure
  workspaceAccordionExists: boolean;
  roleBadgeDisplayed: boolean;
  permissionCategoriesExist: boolean;

  // Test 3: Permission Status
  permissionRowsExist: boolean;
  statusIndicatorsCorrect: boolean;

  // Test 4: Disabled Edit Button (edit button visible)
  editButtonExists: boolean;

  // Test 5: Legend
  legendVisible: boolean;
}

// ============================================================================
// Test Configuration
// ============================================================================

const timestamp = Date.now();
const USERNAME = `perm_test_${timestamp}`;
const PASSWORD = config.DEFAULT_PASSWORD;

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * "Your role and permissions", the lower half of Settings → Profile, for scoped searches.
 * (The helper keeps its name: every lookup below was scoped to the pop-up this replaced.)
 */
function getSettingsDialog(page: Page) {
  return page.getByTestId('your-permissions');
}

/**
 * Open the Settings page from the TopBar dropdown menu, at Profile.
 */
async function openSettingsFromTopBar(page: Page): Promise<boolean> {
  console.log('\n  Opening Settings from TopBar...');

  try {
    // First close any open modals
    await closeAnyModals(page);
    await openSettings(page, 'profile');
    console.log('    Settings opened at Profile');
    return true;
  } catch (error) {
    console.error('    Error opening Settings from TopBar:', error);
    return false;
  }
}

/**
 * Bring your own permissions into view. They are under Profile, below the profile form.
 */
async function navigateToPermissionsTab(page: Page): Promise<boolean> {
  console.log('\n  Going to "Your role and permissions"...');

  try {
    const own = getSettingsDialog(page);
    if (!await isVisibleWithin(own, 10_000)) {
      console.log('    "Your role and permissions" is not under Profile');
      return false;
    }
    await own.scrollIntoViewIfNeeded();
    const text = await own.textContent().catch(() => '');
    console.log('    Permissions content preview:', text?.substring(0, 200));
    return true;
  } catch (error) {
    console.error('    Error reaching the permissions:', error);
    return false;
  }
}

/** "You"'s sections, each by the whole name its row carries. */
const OWN_SECTIONS = [
  ['profile', 'Profile'], ['appearance', 'Appearance'], ['notifications', 'Notifications'],
  ['privacy', 'Privacy'], ['security', 'Sign-in and devices'], ['advanced', 'Advanced'],
] as const;

/**
 * Count "You"'s sections in the list that carry their whole name. Read from the
 * DOM, not by visibility: below 768px the open section replaces the list.
 */
async function countOwnSections(page: Page): Promise<number> {
  let named = 0;
  for (const [id, name] of OWN_SECTIONS) {
    const text = await settingsNavRow(page, id).textContent({ timeout: 3000 }).catch(() => null);
    if (text?.trim() === name) named++;
  }
  return named;
}

/**
 * Whether your own permissions are part of the Profile section.
 */
async function permissionsAreUnderProfile(page: Page): Promise<boolean> {
  const heading = settingsSection(page, 'profile').getByTestId('your-permissions').getByRole('heading', { name: 'Your role and permissions' });
  return await isVisibleWithin(heading, 10_000);
}

/**
 * Check if workspace accordion exists
 */
async function workspaceAccordionExists(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  // Look for workspace text or Building2 icon
  // "Root Workspace" was in this list twice. The sidebar's members heading was
  // given one noun and no screen says those words any more, so both entries
  // were dead -- and a dead entry in a fallback list is worse than none: it
  // reads as coverage, and the list quietly gets shorter than it looks.
  const workspaceSelectors = [
    'text="Your role and permissions"',
    '[data-state] button:has-text("Workspace")',
  ];

  for (const selector of workspaceSelectors) {
    const element = dialog.locator(selector).first();
    if (await isVisibleWithin(element, 1000)) {
      console.log(`    Found workspace element: ${selector}`);
      return true;
    }
  }
  return false;
}

/**
 * Check if role badge is displayed
 */
async function roleBadgeDisplayed(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  // Role badges have specific styling - look for Admin, Owner, Member, Guest, or Unknown badges
  const roleBadges = [
    'span:has-text("Admin")',
    'span:has-text("Owner")',
    'span:has-text("Member")',
    'span:has-text("Guest")',
    'span:has-text("Unknown")', // Also check for Unknown role badge
  ];

  for (const selector of roleBadges) {
    const badge = dialog.locator(selector).first();
    if (await isVisibleWithin(badge, 1000)) {
      const text = await badge.textContent();
      console.log(`    Found role badge: ${text}`);
      return true;
    }
  }

  return false;
}

/**
 * Check if permission categories exist (Content, Messaging, etc.)
 */
async function permissionCategoriesExist(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  const categories = ['Content', 'Messaging', 'Files', 'Rooms', 'Offices'];
  let foundCount = 0;

  for (const category of categories) {
    const categoryElement = dialog.locator(`text="${category}"`).first();
    if (await isVisibleWithin(categoryElement, 1000)) {
      foundCount++;
    }
  }

  console.log(`    Found ${foundCount}/${categories.length} permission categories`);
  return foundCount >= 2; // At least 2 categories should be visible
}

/**
 * Check if permission rows with status indicators exist
 */
async function permissionRowsExist(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  // Look for permission labels like "View content", "Edit documents", etc.
  const permissionLabels = [
    'View content',
    'Edit content',
    'Edit documents',
    'Send messages',
    'Read messages',
  ];

  let foundCount = 0;
  for (const label of permissionLabels) {
    const row = dialog.locator(`text="${label}"`).first();
    if (await isVisibleWithin(row, 1000)) {
      foundCount++;
    }
  }

  console.log(`    Found ${foundCount}/${permissionLabels.length} permission rows`);
  return foundCount >= 1;
}

/**
 * Check if status indicators (Allowed/Denied) are correct
 */
async function statusIndicatorsCorrect(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  // Look for Allowed or Denied text with corresponding icons
  const allowedIndicator = dialog.locator('text="Allowed"').first();
  const deniedIndicator = dialog.locator('text="Denied"').first();

  const hasAllowed = await isVisibleWithin(allowedIndicator, 2000);
  const hasDenied = await isVisibleWithin(deniedIndicator, 2000);

  // At least one status indicator should be visible
  if (hasAllowed || hasDenied) {
    console.log(`    Status indicators found: Allowed=${hasAllowed}, Denied=${hasDenied}`);
    return true;
  }

  // Check for CheckCircle or XCircle icons as fallback
  const checkIcon = dialog.locator('.lucide-check-circle-2, [class*="check-circle"]').first();
  const xIcon = dialog.locator('.lucide-x-circle, [class*="x-circle"]').first();

  const hasCheckIcon = await isVisibleWithin(checkIcon, 1000);
  const hasXIcon = await isVisibleWithin(xIcon, 1000);

  console.log(`    Icons found: CheckCircle=${hasCheckIcon}, XCircle=${hasXIcon}`);
  return hasCheckIcon || hasXIcon;
}

/**
 * Is "Edit" offered on the space's page, and offered to this user (the workspace's Owner)?
 *
 * It is a row of the space header's one "⋯" menu now (OfficeLayout, `office-edit-content`), not a
 * button in the header: `button:has-text("Edit")` matched nothing. A row the user may not use is
 * drawn with aria-disabled and its reason, so an enabled row is the permission, not just the control.
 */
async function editButtonExists(page: Page): Promise<boolean> {
  // Settings is a page, not a pop-up: leave it for the space it was opened from, where the header is.
  if (await page.getByTestId('settings-page').isVisible()) await leaveSettings(page);
  await closeAnyModals(page);
  if (!(await isVisibleWithin(page.getByTestId('office-more').first(), 10_000))) {
    console.log('  The space header\'s "⋯" menu is not on the page');
    return false;
  }
  await openSpaceMenu(page);
  const edit = page.getByTestId('office-edit-content').first();
  const offered = await isVisibleWithin(edit, 5_000) && (await edit.getAttribute('aria-disabled')) !== 'true';
  await page.keyboard.press('Escape');
  return offered;
}

/**
 * Check if the legend is visible under your permissions
 */
async function legendVisible(page: Page): Promise<boolean> {
  const dialog = getSettingsDialog(page);
  const legend = dialog.locator('text="Legend"').first();
  return await isVisibleWithin(legend, 2000);
}

// ============================================================================
// Main Test
// ============================================================================

async function runTest(): Promise<boolean> {
  const harness = await TestHarness.create({
    restartBackend: true,
    testName: 'Permissions System Test',
    reportFileName: 'PERMISSIONS_TEST_REPORT.json',
    metadata: { username: USERNAME },
  });
  const uxTracker = harness.uxTracker;

  console.log(`Username: ${USERNAME}`);
  console.log(`Password: ${PASSWORD}`);
  console.log('');

  // Setup browser
  const { browser, context } = await createBrowser();

  const results: TestResults = {
    settingsPageOpens: false,
    ownSectionsExist: false,
    permissionsUnderProfile: false,
    workspaceAccordionExists: false,
    roleBadgeDisplayed: false,
    permissionCategoriesExist: false,
    permissionRowsExist: false,
    statusIndicatorsCorrect: false,
    editButtonExists: false,
    legendVisible: false,
  };

  try {
    const page = await context.newPage();
    await skipNewFeaturesWhenShown(page);

    // Setup console capture - exclude verbose permission messages
    setupConsoleCapture(page, 'PermTest', ['error', 'Error', 'ILM']);

    // ========== STEP 0: Create account and login ==========
    console.log('\n' + '─'.repeat(50));
    console.log('STEP 0: Create Account and Login');
    console.log('─'.repeat(50));

    const accountCreated = await createAccount(page, USERNAME, {
      isFirstUser: true,
      password: PASSWORD,
      uxTracker,
    });

    if (!accountCreated) {
      console.log('  FATAL: Account creation failed');
      throw new Error('Account creation failed');
    }

    await takeScreenshot(page, 'perm_00_account_created');

    // Wait for workspace to load
    await waitForWorkspaceLoaded(page, 60000);

    // Dismiss any modals that appear after account creation (like Connection Preferences)
    console.log('  Dismissing any initial modals...');

    // The slideshow first, by its own Skip. The generic list below never aims inside it: it took
    // its Pause control for a close button, and an installed handler cannot answer a click aimed
    // inside the slideshow. One that opens later is answered by the handler at the next action.
    const newFeatures = page.getByTestId('new-features-modal');
    if (await newFeatures.isVisible()) await skipSlideshow(newFeatures);
    const otherDialog = '[role="dialog"]:not([data-testid="new-features-modal"])';

    // Try to close Connection Preferences modal by clicking its close button
    // The close button is positioned absolutely in the top-right corner
    const closeSelectors = [
      `${otherDialog} button.absolute`,                         // The close button has absolute positioning
      `${otherDialog} button:has(svg)`,                         // Any button with SVG icon
      `${otherDialog} button[class*="right-4"][class*="top-4"]`, // Button with right-4 top-4 classes
      `${otherDialog} button >> nth=0`,                         // First button in dialog
    ];

    for (const selector of closeSelectors) {
      const closeBtn = page.locator(selector).first();
      if (await isVisibleWithin(closeBtn, 1000)) {
        console.log(`  Found close button with selector: ${selector}`);
        await closeBtn.click();
        await sleep(800);
        break;
      }
    }

    // Verify modal is closed
    // No dialog is titled "Connection Preferences"; this has been asking
    // whether a modal that cannot exist is still open, and always getting
    // false. Ask about the dialog that is actually there.
    const modalStillOpen = await isVisibleWithin(page.locator('[role="dialog"]'), 500);
    if (modalStillOpen) {
      console.log('  Modal still open, trying Escape key...');
      await page.keyboard.press('Escape');
      await sleep(500);
    }

    await sleep(500);

    // ========== TEST 1: Settings Page - Your Permissions ==========
    console.log('\n' + '─'.repeat(50));
    console.log('TEST 1: Settings Page - Your Permissions');
    console.log('─'.repeat(50));

    results.settingsPageOpens = await openSettingsFromTopBar(page);
    await takeScreenshot(page, 'perm_01_settings_page');

    if (results.settingsPageOpens) {
      // "You"'s six sections, each with its whole name.
      const sectionCount = await countOwnSections(page);
      results.ownSectionsExist = sectionCount === OWN_SECTIONS.length;
      console.log(`  Own sections: ${sectionCount} (expected: ${OWN_SECTIONS.length}: ${OWN_SECTIONS.map(([, name]) => name).join(', ')}) - ${results.ownSectionsExist ? 'PASS' : 'FAIL'}`);

      // Your own permissions were the pop-up's "Perms" tab; they are under Profile now.
      results.permissionsUnderProfile = await permissionsAreUnderProfile(page);
      console.log(`  Permissions under Profile: ${results.permissionsUnderProfile ? 'PASS' : 'FAIL'}`);

      await takeScreenshot(page, 'perm_02_sections_checked');
    }

    // ========== TEST 2: Accordion Structure ==========
    console.log('\n' + '─'.repeat(50));
    console.log('TEST 2: Permissions Accordion Structure');
    console.log('─'.repeat(50));

    if (results.permissionsUnderProfile) {
      const navigated = await navigateToPermissionsTab(page);
      await sleep(1000);
      await takeScreenshot(page, 'perm_03_permissions');

      if (navigated) {
        // Check workspace accordion
        results.workspaceAccordionExists = await workspaceAccordionExists(page);
        console.log(`  Workspace accordion: ${results.workspaceAccordionExists ? 'PASS' : 'FAIL'}`);

        // Check role badge
        results.roleBadgeDisplayed = await roleBadgeDisplayed(page);
        console.log(`  Role badge displayed: ${results.roleBadgeDisplayed ? 'PASS' : 'FAIL'}`);

        // Expand workspace accordion if needed and check categories (scoped to dialog)
        const dialogForAccordion = getSettingsDialog(page);
        const workspaceHeader = dialogForAccordion.locator('[data-state="closed"] button').first();
        if (await isVisibleWithin(workspaceHeader, 1000)) {
          await workspaceHeader.click();
          await sleep(500);
        }

        results.permissionCategoriesExist = await permissionCategoriesExist(page);
        console.log(`  Permission categories: ${results.permissionCategoriesExist ? 'PASS' : 'FAIL'}`);

        await takeScreenshot(page, 'perm_04_accordion_expanded');
      }
    }

    // ========== TEST 3: Permission Status Indicators ==========
    console.log('\n' + '─'.repeat(50));
    console.log('TEST 3: Permission Status Indicators');
    console.log('─'.repeat(50));

    // Expand a category to see permission rows (scoped to dialog)
    const dialog = getSettingsDialog(page);
    const contentCategory = dialog.locator('button:has-text("Content")').first();
    if (await isVisibleWithin(contentCategory, 2000)) {
      await contentCategory.click();
      await sleep(500);
    }

    results.permissionRowsExist = await permissionRowsExist(page);
    console.log(`  Permission rows exist: ${results.permissionRowsExist ? 'PASS' : 'FAIL'}`);

    results.statusIndicatorsCorrect = await statusIndicatorsCorrect(page);
    console.log(`  Status indicators correct: ${results.statusIndicatorsCorrect ? 'PASS' : 'FAIL'}`);

    await takeScreenshot(page, 'perm_05_permission_status');

    // ========== TEST 4: Edit Button Exists ==========
    console.log('\n' + '─'.repeat(50));
    console.log('TEST 4: Edit Button Visibility');
    console.log('─'.repeat(50));

    // We're already in the workspace, just check for Edit button
    results.editButtonExists = await editButtonExists(page);
    console.log(`  Edit button exists: ${results.editButtonExists ? 'PASS' : 'FAIL'}`);

    await takeScreenshot(page, 'perm_06_edit_button');

    // ========== TEST 5: Legend Section ==========
    console.log('\n' + '─'.repeat(50));
    console.log('TEST 5: Legend Section');
    console.log('─'.repeat(50));

    // Back to Settings → Profile, and down to the legend under the permissions
    await openSettingsFromTopBar(page);
    await navigateToPermissionsTab(page);
    await getSettingsDialog(page).locator('text="Legend"').first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);

    results.legendVisible = await legendVisible(page);
    console.log(`  Legend visible: ${results.legendVisible ? 'PASS' : 'FAIL'}`);

    await takeScreenshot(page, 'perm_07_legend');

    // ========== RESULTS ==========
    console.log('\n' + '='.repeat(60));
    console.log('TEST RESULTS');
    console.log('='.repeat(60));

    const allPassed =
      results.settingsPageOpens &&
      results.ownSectionsExist &&
      results.permissionsUnderProfile &&
      results.workspaceAccordionExists &&
      results.roleBadgeDisplayed &&
      results.permissionCategoriesExist &&
      results.permissionRowsExist &&
      results.statusIndicatorsCorrect &&
      results.editButtonExists &&
      results.legendVisible;

    console.log('\nTest 1: Settings Page');
    console.log(`  Settings page opens:         ${results.settingsPageOpens ? 'PASS' : 'FAIL'}`);
    console.log(`  Own sections exist:          ${results.ownSectionsExist ? 'PASS' : 'FAIL'}`);
    console.log(`  Permissions under Profile:   ${results.permissionsUnderProfile ? 'PASS' : 'FAIL'}`);

    console.log('\nTest 2: Accordion Structure');
    console.log(`  Workspace accordion:         ${results.workspaceAccordionExists ? 'PASS' : 'FAIL'}`);
    console.log(`  Role badge displayed:        ${results.roleBadgeDisplayed ? 'PASS' : 'FAIL'}`);
    console.log(`  Permission categories:       ${results.permissionCategoriesExist ? 'PASS' : 'FAIL'}`);

    console.log('\nTest 3: Permission Status');
    console.log(`  Permission rows exist:       ${results.permissionRowsExist ? 'PASS' : 'FAIL'}`);
    console.log(`  Status indicators correct:   ${results.statusIndicatorsCorrect ? 'PASS' : 'FAIL'}`);

    console.log('\nTest 4: Edit Button');
    console.log(`  Edit button exists:          ${results.editButtonExists ? 'PASS' : 'FAIL'}`);

    console.log('\nTest 5: Legend');
    console.log(`  Legend visible:              ${results.legendVisible ? 'PASS' : 'FAIL'}`);

    harness.finalize(allPassed, results);

    return allPassed;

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
