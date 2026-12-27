import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { newParityContext } from '../ci-parity.mjs';
import { settled } from './checks-controls.mjs';
import { tabKey } from './checks-home.mjs';

/**
 * "Edit Page" at the right end of the tab row (scenarios-space-day), on a space and on Home, with few
 * tabs and with the most there can be: a 44px target inside the row and the screen, which covers no
 * tab and does not move when the tabs scroll under it. It is there on the Page tab only, and Cancel and
 * Save take its place while the page is edited. Refused, it is greyed and says why, inside the
 * screen, to a pointer over it, to the keyboard and to a tap. axe finds nothing serious.
 */
const REASON = "Your role (Member) can't edit this page. Ask an admin for “Edit documents”.";
const PHONE = 600;
const EDGE_PX = 24;
const CASES = [['a space', '&node=rel'], ['Home', '&node=root'], ['many tabs', '&node=rel&tabs=many'], ['Home, many tabs', '&node=root&tabs=many']];
const editPage = (page) => page.getByRole('button', { name: 'Edit Page', exact: true });

const measure = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const one = (id) => document.querySelector(`[data-testid="${id}"]`);
  const edit = one('office-edit-content');
  const e = box(edit);
  const hit = document.elementFromPoint((e.left + e.right) / 2, (e.top + e.bottom) / 2);
  return { edit: e, opacity: parseFloat(getComputedStyle(edit.firstElementChild).opacity), hit: edit.contains(hit), row: box(one('node-tab-row')), scroller: box(one('node-tab-scroller')), add: box(one('node-tab-add')), sideways: document.documentElement.scrollWidth - innerWidth };
};

async function open(page, url, query) {
  await page.goto(`${url('space-day')}&tab=page${query}`);
  await editPage(page).waitFor();
  await settled(page);
}

async function itStandsAtTheEndOfTheRow({ page, url, viewport }) {
  for (const refused of [false, true]) for (const [what, query] of CASES) {
    const where = `${what}${refused ? ', refused' : ''}, ${viewport.width}px`;
    await open(page, url, `${query}${refused ? '&edit=refused' : ''}`);
    const m = await page.evaluate(measure);
    assert.ok(m.edit.width >= 43.5 && m.edit.height >= 43.5, `${where}: Edit Page is ${Math.round(m.edit.width)}x${Math.round(m.edit.height)}px`);
    assert.ok(m.hit, `${where}: something covers Edit Page`);
    assert.ok(m.edit.top >= m.row.top - 0.5 && m.edit.bottom <= m.row.bottom + 0.5, `${where}: Edit Page leaves the tab row`);
    assert.ok(m.edit.right <= m.row.right + 0.5 && m.row.right - m.edit.right <= EDGE_PX, `${where}: Edit Page ends ${Math.round(m.row.right - m.edit.right)}px before the row does`);
    assert.ok(m.edit.right <= viewport.width + 0.5 && m.sideways <= 0, `${where}: Edit Page leaves the screen`);
    assert.ok(m.scroller.right <= m.add.left + 0.5 && m.add.right <= m.edit.left + 0.5, `${where}: the tabs (to ${Math.round(m.scroller.right)}), "+" (to ${Math.round(m.add.right)}) and Edit Page (from ${Math.round(m.edit.left)}) cover each other`);
    assert.equal(m.opacity < 1, refused, `${where}: it is ${m.opacity < 1 ? '' : 'not '}greyed`);

    const last = page.getByRole('tablist', { name: 'Page tabs' }).getByRole('tab').last();
    await last.scrollIntoViewIfNeeded();
    const after = await page.evaluate(measure);
    const tab = await last.boundingBox();
    assert.ok(Math.abs(after.edit.left - m.edit.left) < 0.5, `${where}: Edit Page moved when the tabs scrolled`);
    assert.ok(tab.x + tab.width <= after.edit.left + 0.5, `${where}: the last tab ends under Edit Page`);
  }
}

async function itIsForThePageTabOnly({ page, url }) {
  await open(page, url, '&node=rel');
  await page.getByRole('tab', { name: 'Chat' }).click();
  await page.getByRole('tab', { name: 'Chat', selected: true }).waitFor();
  assert.equal(await editPage(page).count(), 0, 'Edit Page stands over the chat');
  await page.getByRole('tab', { name: 'Page' }).click();
  await editPage(page).click();
  await page.getByTestId('office-save-content').waitFor();
  assert.equal(await editPage(page).count(), 0, 'Edit Page stands beside Save');
  await page.getByTestId('office-cancel-edit').click();
  await editPage(page).waitFor();
}

/** The words, drawn once as the tooltip and whole on the screen. */
async function assertSaysWhy(page, how) {
  const said = page.getByTestId('office-edit-reason');
  await said.waitFor({ state: 'visible', timeout: 3000 }).catch(() => assert.fail(`${how}: the reason is not shown`));
  await settled(page);
  assert.ok((await said.innerText()).startsWith(REASON), `${how}: it says "${await said.innerText()}"`);
  const b = await said.boundingBox();
  const { width } = page.viewportSize();
  assert.ok(b.x >= 0 && b.x + b.width <= width + 0.5, `${how}: the reason leaves the screen (${Math.round(b.x)}..${Math.round(b.x + b.width)} of ${width}px)`);
}
const saysNothing = (page) => page.getByTestId('office-edit-reason').waitFor({ state: 'detached', timeout: 3000 });

async function aRefusalSaysWhy({ page, url, viewport }) {
  await open(page, url, '&node=root&edit=refused');
  await editPage(page).hover();
  await assertSaysWhy(page, 'hover');
  // In steps: after one jump Radix still counts the pointer on its way to the tooltip.
  await page.mouse.move(5, viewport.height - 5, { steps: 32 });
  await saysNothing(page);

  await page.getByTestId('node-tab-add').focus();
  await page.keyboard.press(tabKey(page));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.testid), 'office-edit-content', 'Tab does not reach a refused Edit Page');
  await assertSaysWhy(page, 'keyboard focus');
  await page.keyboard.press('Enter');
  assert.equal(await page.getByTestId('office-save-content').count(), 0, 'a refused Edit Page opened the editor');

  if (viewport.width >= PHONE) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await open(phone, url, '&node=root&edit=refused');
    // A finger at its middle: Playwright's own tap waits for ever on an aria-disabled button.
    const at = await editPage(phone).boundingBox();
    await phone.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await assertSaysWhy(phone, 'tap');
  } finally {
    await context.close();
  }
}

async function axeFindsNothing({ page, url }) {
  for (const more of ['', '&edit=refused']) {
    await open(page, url, `&node=root${more}`);
    if (more !== '') { await editPage(page).hover(); await assertSaysWhy(page, 'hover'); }
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="node-tab-row"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), [], `axe${more}`);
  }
}

export const EDIT_PAGE_CHECKS = {
  'editPage:itStandsAtTheEndOfTheRow': itStandsAtTheEndOfTheRow,
  'editPage:itIsForThePageTabOnly': itIsForThePageTabOnly,
  'editPage:aRefusalSaysWhy': aRefusalSaysWhy,
  'editPage:axeFindsNothing': axeFindsNothing,
};
