import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { reachByScrolling } from './overflow-probe.mjs';
import { AxeBuilder } from '@axe-core/playwright';
import { tabKey } from './checks-home.mjs';

/**
 * Settings is a page in the shell, not a pop-up: the list of sections beside the open one, every
 * section's whole name readable at every width (the pop-up's eight-column grid cut "Advanced" to
 * "Advan…" and drew icons with no words on a phone). On a phone the list comes first and the section
 * replaces it, with a 44px way back, and nothing scrolls sideways. Measured by bounding box in the
 * real shell (scenarios-settings).
 */
const OWNER_SEES = ['Profile', 'Appearance', 'Notifications', 'Privacy', 'Volunteer', 'Sign-in and devices', 'Advanced', 'About', 'General', 'Members and roles', 'Network', 'Apps', 'Plan and billing'];
const MEMBER_SEES = ['Profile', 'Appearance', 'Notifications', 'Privacy', 'Volunteer', 'Sign-in and devices', 'Advanced', 'About', 'Apps'];
const SECTION_IDS = ['profile', 'appearance', 'notifications', 'privacy', 'volunteer', 'security', 'advanced', 'about', 'general', 'members', 'network', 'apps', 'billing'];
const PHONE = 600;
const TOUCH_TARGET = 44;
const at = (url, section, as = 'owner') => `${url('settings-page')}&as=${as}${section === null ? '' : `&section=${section}`}`;

const layout = () => {
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const nav = document.querySelector('[data-testid="settings-nav"]');
  const section = document.querySelector('[data-testid="settings-section"]');
  const back = document.querySelector('[data-testid="settings-back"]');
  return {
    nav: shown(nav) ? box(nav) : null, section: shown(section) ? box(section) : null, back: shown(back) ? box(back) : null,
    main: box(document.querySelector('#main-content')),
    rows: [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((a) => {
      const label = a.querySelector('span'); const r = a.getBoundingClientRect(); const l = label.getBoundingClientRect();
      return { name: label.textContent, height: r.height, cut: label.scrollWidth > label.clientWidth + 1 || l.right > r.right + 0.5 || l.left < r.left - 0.5, ellipsis: getComputedStyle(label).textOverflow === 'ellipsis', current: a.getAttribute('aria-current') };
    }),
    groups: [...document.querySelectorAll('[data-testid="settings-nav"] h2')].map((h) => h.textContent),
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    sectionSideways: section ? section.scrollWidth - section.clientWidth : 0,
    title: document.querySelector('#settings-section-title')?.textContent ?? null,
    focus: document.activeElement?.id || document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName,
  };
};

async function settingsIsAPageWithEveryNameWhole({ page, url, viewport }) {
  await page.goto(at(url, 'advanced'));
  await page.getByRole('heading', { level: 1, name: 'Advanced' }).waitFor();
  await settled(page);
  const m = await page.evaluate(layout);
  assert.equal(m.dialogs, 0, 'Settings opened a dialog');
  assert.deepEqual(m.groups, ['You', 'Tidewater Labs'], `the list's groups are ${m.groups.join(', ')}`);
  assert.deepEqual(m.rows.map((r) => r.name), OWNER_SEES, `the list reads ${m.rows.map((r) => r.name).join(', ')}`);
  assert.equal(m.sideways <= 1 && m.sectionSideways <= 1, true, `the page scrolls sideways by ${m.sideways}px, the section by ${m.sectionSideways}px`);
  assert.ok(m.section !== null, 'the open section is not drawn');
  assert.ok(m.section.left >= m.main.left - 1 && m.section.right <= m.main.right + 1, 'the section is not inside the page');
  if (viewport.width >= PHONE) {
    assert.ok(m.nav !== null, 'the list is not beside the section');
    assert.deepEqual(m.rows.filter((r) => r.cut || r.ellipsis).map((r) => r.name), [], 'these names are cut off');
    assert.ok(m.nav.right <= m.section.left + 1, `the list (to ${Math.round(m.nav.right)}px) overlaps the section (from ${Math.round(m.section.left)}px)`);
    assert.equal(m.rows.find((r) => r.current === 'page')?.name, 'Advanced', 'the open section is not marked in the list');
    assert.equal(m.back, null, 'a way back to the list is drawn beside the list');
  } else {
    assert.equal(m.nav, null, 'the list is still drawn with a section open on a phone');
    assert.ok(m.back !== null && m.back.height >= TOUCH_TARGET, `the way back is ${m.back ? Math.round(m.back.height) : 0}px tall`);
  }
}

async function aPhoneShowsTheListThenTheSection({ page, url, viewport }) {
  await page.goto(at(url, null));
  await page.getByTestId('settings-nav-privacy').waitFor();
  await settled(page);
  const first = await page.evaluate(layout);
  if (viewport.width >= PHONE) {
    assert.ok(first.nav !== null && first.section !== null, 'a wide screen does not show the list and a section together');
    assert.equal(first.title, 'Profile', `with no section named, a wide screen opens ${first.title}`);
    return;
  }
  assert.ok(first.nav !== null && first.section === null, 'a phone does not start on the list alone');
  assert.deepEqual(first.rows.map((r) => r.name), OWNER_SEES);
  assert.deepEqual(first.rows.filter((r) => r.cut || r.ellipsis).map((r) => r.name), [], 'these names are cut off on a phone');
  assert.deepEqual(first.rows.filter((r) => r.height < TOUCH_TARGET).map((r) => `${r.name} ${Math.round(r.height)}px`), [], 'these rows are under 44px');
  assert.ok(first.sideways <= 1, `the list scrolls sideways by ${first.sideways}px`);
  assert.deepEqual(first.rows.filter((r) => r.current !== null).map((r) => r.name), [], 'a row is marked as open while only the list is on screen');
  await page.getByTestId('settings-nav-privacy').click();
  await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
  const opened = await page.evaluate(layout);
  assert.ok(opened.nav === null && opened.section !== null, 'choosing a section did not replace the list with it');
  assert.equal(opened.focus, 'settings-section-title', `focus went to ${opened.focus}, not the section's heading`);
  await page.getByTestId('settings-back').click();
  await page.getByTestId('settings-nav-privacy').waitFor();
  const back = await page.evaluate(layout);
  assert.ok(back.nav !== null && back.section === null, 'the way back did not return to the list');
  assert.equal(back.focus, 'settings-nav-privacy', `focus went to ${back.focus}, not the row that was left`);
}

async function aMemberSeesNoAdministration({ page, url }) {
  await page.goto(at(url, null, 'member'));
  await page.getByTestId('settings-nav-profile').waitFor();
  const names = await page.locator('[data-testid^="settings-nav-"]').evaluateAll((all) => all.map((a) => a.textContent));
  assert.deepEqual(names, MEMBER_SEES, `a member's list reads ${names.join(', ')}`);
}

/** Every section, every width: nothing wider than the page, and nothing drawn past its right edge. */
async function everySectionFitsItsPage({ page, url, viewport }) {
  const wide = [];
  for (const id of SECTION_IDS) {
    await page.goto(at(url, id));
    await page.locator(`[data-testid="settings-section"][data-section="${id}"]`).waitFor();
    await page.waitForTimeout(700);
    await settled(page);
    const found = await page.evaluate((width) => {
      const section = document.querySelector('[data-testid="settings-section"]');
      const edge = Math.min(width, section.getBoundingClientRect().right);
      const past = [...section.querySelectorAll('*')].filter((el) => {
        if (el.getClientRects().length === 0 || el.closest('.sr-only') || el.closest('table')) return false;
        return el.getBoundingClientRect().right > edge + 1;
      }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} to ${Math.round(el.getBoundingClientRect().right)}px`);
      const sideways = Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, section.scrollWidth - section.clientWidth);
      return { past, sideways };
    }, viewport.width);
    if (found.sideways > 1) wide.push(`${id} scrolls sideways by ${found.sideways}px`);
    if (found.past.length > 0) wide.push(`${id}: ${found.past.join(', ')}`);
  }
  assert.deepEqual(wide, [], wide.join(' | '));
}

const smallTargets = ({ min, skip }) => [...document.querySelectorAll('[data-testid="settings-page"] :is(a, button, [role="button"], [role="tab"], [role="radio"], input:not([type="hidden"]), select, textarea)')]
  .filter((el) => el.tabIndex >= 0 && !el.disabled && !el.closest('[aria-hidden="true"]') && !el.matches(skip))
  .map((el) => ({ el, r: el.getBoundingClientRect() }))
  .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < min || r.height < min))
  .map(({ el, r }) => `${el.tagName.toLowerCase()}[${el.dataset.testid ?? el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 24)}] ${Math.round(r.width)}x${Math.round(r.height)}`);

/** With a finger, every control in every section is 44px both ways; a switch's track and a box keep their drawn size. */
async function everySectionHas44pxTargets({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true });
  try {
    const touch = await context.newPage();
    const small = [];
    for (const id of [null, ...SECTION_IDS]) {
      await touch.goto(at(url, id));
      await touch.locator(id === null ? '[data-testid="settings-nav"]' : `[data-testid="settings-section"][data-section="${id}"]`).waitFor();
      await touch.waitForTimeout(700);
      await settled(touch);
      const found = await touch.evaluate(smallTargets, { min: TOUCH_TARGET, skip: '[role="switch"], [role="checkbox"], input[type="checkbox"], input[type="radio"], input[type="range"], [role="slider"]' });
      if (found.length > 0) small.push(`${id ?? 'list'}: ${found.slice(0, 5).join(', ')}`);
    }
    assert.deepEqual(small, [], small.join(' | '));
  } finally {
    await context.close();
  }
}

/** The list is links: a keyboard walks it in order and Enter opens the row it is on. */
async function theKeyboardWalksTheList({ page, url, viewport }) {
  if (viewport.width < PHONE) return;
  await page.goto(at(url, 'profile'));
  await page.getByTestId('settings-nav-profile').waitFor();
  // Safari's Tab skips links unless keyboard navigation is on; Option-Tab is its Tab to every control.
  const tab = tabKey(page);
  await page.getByTestId('settings-nav-profile').focus();
  await page.keyboard.press(tab);
  await page.keyboard.press(tab);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'settings-nav-notifications', 'two Tabs from Profile did not reach Notifications');
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.boxShadow !== 'none' || s.outlineStyle !== 'none'; });
  assert.ok(ring, 'the focused row shows no focus ring');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { level: 1, name: 'Notifications' }).waitFor();
}

/** Signed out, the first screen's settings are a page of the device's own sections, with the way back. */
async function aSignedOutDeviceHasItsOwnPage({ page, url, viewport }) {
  await page.goto(url('device-settings'));
  await page.getByTestId('settings-nav-appearance').waitFor();
  await settled(page);
  const m = await page.evaluate(layout);
  assert.deepEqual(m.rows.map((r) => r.name), ['Appearance', 'Notifications', 'Privacy', 'Sign-in and devices', 'Advanced', 'About']);
  assert.deepEqual(m.groups, ['You']);
  assert.ok(m.sideways <= 1, `the device's settings scroll sideways by ${m.sideways}px`);
  const back = await page.getByTestId('device-settings-back').boundingBox();
  assert.ok(back.height >= TOUCH_TARGET, `the way back to the first screen is ${Math.round(back.height)}px tall`);
  if (viewport.width < PHONE) await page.getByTestId('settings-nav-appearance').click();
  await page.getByRole('heading', { level: 1, name: 'Appearance' }).waitFor();
  await page.getByTestId('device-settings-back').click();
  await page.getByTestId('first-screen').waitFor();
}

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Every section passes axe at AA, contrast included, in the theme and at the width of the run. The list a phone shows first is scanned too. */
async function everySectionPassesAxe({ page, url, viewport }) {
  const found = [];
  for (const id of [...(viewport.width < PHONE ? [null] : []), ...SECTION_IDS]) {
    await page.goto(at(url, id));
    await page.locator(id === null ? '[data-testid="settings-nav"]' : `[data-testid="settings-section"][data-section="${id}"]`).waitFor();
    await page.waitForTimeout(700);
    await settled(page);
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="settings-page"]').withTags(WCAG).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) found.push(`${id ?? 'list'}: ${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`);
  }
  assert.deepEqual(found, [], found.join(' | '));
}

/** What an on-screen keyboard leaves of a 390x844 phone: the visual viewport iOS reports with it up. */
const KEYBOARD_LEAVES_PX = 508;

/**
 * With the on-screen keyboard up, the shell is as tall as what is left (keyboard-inset.ts publishes the
 * visual viewport as --app-height), so a focused field is above the keyboard and the form's own button can
 * be scrolled to above it: nothing is under the keyboard to be covered. The keyboard is stood in for by the
 * height it leaves (the window is made that tall, which is what the visual viewport reports with one up);
 * a real one cannot be raised here, nor by simctl.
 */
async function aFieldAndItsButtonStayAboveTheKeyboard({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  const forms = [['profile', '#settings-title', '[data-testid="profile-save"]'], ['general', '#workspace-settings-description', '[data-testid="workspace-settings-save"]'], ['device', null, null]];
  for (const [section, field, button] of forms) {
    if (section === 'device') {
      await page.goto(`${url('device-settings')}&section=privacy`);
      await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
    } else {
      await page.goto(at(url, section));
      await page.locator(field).waitFor();
    }
    await settled(page);
    // The keyboard, as the page meets it: the visual viewport is what it leaves. The app reads that itself.
    await page.setViewportSize({ width: viewport.width, height: KEYBOARD_LEAVES_PX });
    await page.waitForFunction((px) => Math.round(document.querySelector('[data-testid="app-shell"], [data-testid="device-settings"]').getBoundingClientRect().bottom) <= px + 1, KEYBOARD_LEAVES_PX, { timeout: 3000 }).catch(() => {});
    const shell = await page.evaluate(() => { const el = document.querySelector('[data-testid="app-shell"], [data-testid="device-settings"]'); return Math.round(el.getBoundingClientRect().bottom); });
    assert.ok(shell <= KEYBOARD_LEAVES_PX + 1, `${section}: the page runs to ${shell}px, under a keyboard that leaves ${KEYBOARD_LEAVES_PX}px`);
    if (field === null) continue;
    await page.locator(field).focus();
    await page.locator(field).scrollIntoViewIfNeeded();
    const focused = await page.locator(field).boundingBox();
    assert.ok(focused.y >= 0 && focused.y + focused.height <= KEYBOARD_LEAVES_PX + 0.5, `${section}: the focused field sits at ${Math.round(focused.y)}..${Math.round(focused.y + focused.height)}px, under the keyboard's edge at ${KEYBOARD_LEAVES_PX}px`);
    const size = await page.locator(field).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(size >= 16, `${section}: the field's text is ${size}px, so iOS zooms the page when it takes focus`);
    // Typed in, as a person would with the keyboard up: the form's button is live once something has changed.
    await page.locator(field).fill('Reliability lead');
    const reach = await page.evaluate(reachByScrolling, button);
    assert.equal(reach, null, `${section}: the form's button cannot be brought above the keyboard: ${reach}`);
    const main = await page.locator(button).boundingBox();
    assert.ok(main.y + main.height <= KEYBOARD_LEAVES_PX + 0.5, `${section}: the form's button ends at ${Math.round(main.y + main.height)}px, under the keyboard`);
    await page.setViewportSize(viewport);
  }
  await page.setViewportSize(viewport);
}

export const SETTINGS_CHECKS = { settingsIsAPageWithEveryNameWhole, aFieldAndItsButtonStayAboveTheKeyboard, everySectionPassesAxe, aPhoneShowsTheListThenTheSection, aMemberSeesNoAdministration, everySectionFitsItsPage, everySectionHas44pxTargets, theKeyboardWalksTheList, aSignedOutDeviceHasItsOwnPage };
