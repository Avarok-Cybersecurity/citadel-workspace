/**
 * The doc view on a phone, measured on the doc-dock harness (check-doc-dock-geometry.mjs):
 *
 * Rows: over the ribbon stand the office header, the room's tabs (no room beside the breadcrumbs
 * and the header's actions) and the document's title bar, holding the chat's tabs and a details
 * button for the roster, who it is shared with and Rename. The chat's tabs take no row of their own.
 *
 * Ribbon: ONE row, right over the page: Undo, Redo, Bold, Italic, Underline, Styles and More, each
 * a 44px target on one line. More discloses the tabs in flow, by keyboard as by pointer, and every
 * control the desktop ribbon offers, and every command of the document's context menu, is reachable
 * there (`reachableAtDesktop` against `reachableOnPhone`): the menu through More's "Actions".
 */
import { AxeBuilder } from '@axe-core/playwright';
import { box, inside, settled } from './measure.mjs';

const TABS = ['home', 'insert', 'layout'];
const QUICK = ['ribbon-undo', 'ribbon-redo', 'ribbon-mark-bold', 'ribbon-mark-italic', 'ribbon-mark-underline', 'ribbon-styles-open', 'docs-ribbon-more'];
/** One row of 44px targets, its padding and border. */
const ONE_ROW_PX = 60;
const MIN_TARGET = 44;
const SERIOUS = ['serious', 'critical'];
const flush = (a, b) => Math.abs(a - b) <= 1;

const rovingIds = (scope) => scope.locator('[data-roving-item]').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.dataset.testid));

async function showTab(page, tab) {
  await page.getByTestId(`docs-ribbon-tab-${tab}`).click();
  await page.getByTestId(`ribbon-${tab}-toolbar`).waitFor({ state: 'visible' });
  await settled(page);
}

/**
 * Opens a popover by its button, reads its toolbar's controls, closes it (a focused control's tip
 * takes the first Escape); null where the button opened nothing (a refused one does not).
 */
async function insidePopover(page, opener) {
  await opener.click();
  const popover = page.locator('[data-radix-popper-content-wrapper] [role="dialog"]');
  if (!await popover.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) return null;
  await settled(page);
  const ids = await rovingIds(popover);
  for (let presses = 0; presses < 2 && await popover.count() > 0; presses += 1) {
    await page.keyboard.press('Escape');
    await settled(page);
  }
  await popover.waitFor({ state: 'detached', timeout: 3000 });
  return ids;
}

/** Every control on every tab of the desktop ribbon: the row's and its More's. */
export async function reachableAtDesktop(page) {
  const ids = new Set();
  for (const tab of TABS) {
    await showTab(page, tab);
    const row = page.getByTestId(`ribbon-${tab}-toolbar`);
    for (const id of await rovingIds(row)) ids.add(id);
    const more = page.getByTestId(`ribbon-${tab}-toolbar-more-open`);
    if (await more.count() > 0) for (const id of await insidePopover(page, more) ?? []) ids.add(id);
  }
  await showTab(page, 'home');
  for (const id of [...ids]) if (id.endsWith('-more-open')) ids.delete(id);
  // And the context menu's commands, opened at the caret (Shift+F10).
  await page.getByTestId('editor-input').focus();
  await page.keyboard.press('Shift+F10');
  for (const id of await menuIds(page)) ids.add(id);
  return ids;
}

/** The document context menu's items, read once it is open, then closed: Escape at once, which this menu must answer. */
async function menuIds(page) {
  const menu = page.getByTestId('docs-context-menu');
  await menu.waitFor({ timeout: 5000 });
  const ids = await menu.locator('[data-testid^="docs-menu-"]').evaluateAll((els) => els.map((el) => el.dataset.testid));
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached', timeout: 3000 });
  return ids;
}

/** Every control the phone ribbon reaches: its row, and under More each tab and each folded group's popover. */
async function reachableOnPhone(page) {
  const ids = new Set(await rovingIds(page.getByTestId('ribbon-quick')));
  for (const tab of TABS) {
    await showTab(page, tab);
    const toolbar = page.getByTestId(`ribbon-${tab}-toolbar`);
    for (const id of await rovingIds(toolbar)) ids.add(id);
    const groups = await toolbar.locator('[data-roving-item][data-testid$="-open"]').evaluateAll((els) => els.map((el) => el.dataset.testid));
    for (const opener of groups) {
      // A folded group's (or a menu's) popover; a refused button (Size before the section is known) opens none.
      for (const id of await insidePopover(page, page.getByTestId(opener)) ?? []) ids.add(id);
    }
  }
  // The context menu's commands, from More's "Actions" beside the tabs.
  // Absent, the menu's commands go missing from the set, which the check names, rather than a timeout.
  const actions = page.getByTestId('docs-ribbon-document-actions');
  if (await actions.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await actions.click();
    for (const id of await menuIds(page)) ids.add(id);
  }
  return ids;
}

export async function phoneRows(page, label, check) {
  const top = await box(page.getByTestId('top-bar-stand-in'));
  const header = await box(page.getByTestId('office-header-slot').locator('xpath=..'));
  const tabs = await box(page.getByTestId('node-tab-row'));
  const bar = await box(page.locator('[data-testid="document-host"] > header'));
  const ribbon = await box(page.getByTestId('docs-ribbon'));
  const stacked = flush(header.y, top.y + top.height) && flush(tabs.y, header.y + header.height) && flush(bar.y, tabs.y + tabs.height) && flush(ribbon.y, bar.y + bar.height);
  check(stacked, `${label}: the office header, the room's tabs and the title bar are the only rows over the ribbon (${[top, header, tabs, bar, ribbon].map((b) => Math.round(b.y)).join(' / ')})`);
  check(bar.height <= ONE_ROW_PX, `${label}: the title bar is one row (${bar.height}px)`);
  const messages = page.getByTestId('chat-tab-messages');
  check(await messages.count() === 1 && inside(await box(messages), bar), `${label}: the chat's tabs stand in the title bar, not a row of their own`);
  const details = page.getByTestId('live-doc-details-open');
  check(await details.count() === 1 && inside(await box(details), bar), `${label}: the document's details fold into one button in the title bar`);
  if (await details.count() === 1) {
    await details.click();
    const pop = page.locator('[data-radix-popper-content-wrapper] [role="dialog"]');
    await pop.waitFor({ state: 'visible', timeout: 3000 });
    await settled(page);
    const said = await pop.textContent();
    const rename = await box(pop.getByTestId('live-doc-rename'));
    check(/2 members/.test(said) && rename.height >= MIN_TARGET - 0.5, `${label}: the details hold the roster and a 44px Rename ("${said.slice(0, 60)}")`);
    await page.keyboard.press('Escape');
    await pop.waitFor({ state: 'detached', timeout: 3000 });
  }
}

export async function phoneRibbon(page, viewport, label, desktopIds, check) {
  const ribbon = await box(page.getByTestId('docs-ribbon'));
  const view = await box(page.getByTestId('page-view'));
  check(ribbon.height <= ONE_ROW_PX && flush(view.y, ribbon.y + ribbon.height), `${label}: the ribbon (${ribbon.height}px) is one row, right over the page`);
  const row = page.getByTestId('ribbon-quick');
  const ids = await rovingIds(row);
  check(JSON.stringify(ids) === JSON.stringify(QUICK), `${label}: the row is Undo, Redo, Bold, Italic, Underline, Styles, More (${ids.join(', ')})`);
  const boxes = await row.locator('[data-roving-item]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  const off = boxes.filter((b) => b.width < MIN_TARGET - 0.5 || b.height < MIN_TARGET - 0.5 || Math.abs(b.top - boxes[0].top) > 1 || b.right > viewport.width + 0.5);
  check(boxes.length === QUICK.length && off.length === 0, `${label}: every control of the row is a 44px target on one line inside the window (${off.length} of ${boxes.length} not)`);
  // With no row there is nothing to key through or disclose: its checks have failed above.
  if (await row.count() === 0) return;
  // By keyboard: into the row, End to More, Enter discloses, Tab reaches the tabs.
  await page.getByTestId('ribbon-undo').focus();
  await page.keyboard.press('End');
  const more = page.getByTestId('docs-ribbon-more');
  const onMore = await more.evaluate((el) => el === document.activeElement);
  await page.keyboard.press('Enter');
  // A person's next key comes after the tabs' roving group has counted its tabs (an effect after mount); until then it is not a Tab stop.
  await page.waitForFunction(() => document.querySelector('[data-testid="docs-ribbon-more-panel"] [role="tablist"]')?.tabIndex === 0, undefined, { timeout: 3000 }).catch(() => undefined);
  await page.keyboard.press('Tab');
  const onTabs = await page.getByTestId('docs-ribbon-tab-home').evaluate((el) => el === document.activeElement);
  check(onMore && await more.getAttribute('aria-expanded') === 'true' && onTabs, `${label}: End reaches More, Enter discloses the tabs, Tab moves into them (${onMore}, ${await more.getAttribute('aria-expanded')}, ${onTabs})`);
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="docs-ribbon"]').analyze();
  const serious = violations.filter((v) => SERIOUS.includes(v.impact)).flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`));
  check(serious.length === 0, `${label}: axe finds nothing serious or critical with More open ${serious.slice(0, 4).join(' | ')}`);
  const reached = await reachableOnPhone(page);
  const missing = [...desktopIds].filter((id) => !reached.has(id));
  const commands = [...desktopIds].filter((id) => id.startsWith('docs-menu-')).length;
  check(desktopIds.size > 20 && commands >= 4 && missing.length === 0, `${label}: every one of the desktop's ${desktopIds.size - commands} ribbon controls and ${commands} context-menu commands is reachable ${missing.slice(0, 5).join(' | ')}`);
  await more.click();
  await page.getByTestId('docs-ribbon-more-panel').waitFor({ state: 'detached', timeout: 3000 });
  await settled(page);
}
