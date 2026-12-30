import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { EDIT_PAGE_CHECKS } from './checks-edit-page.mjs';

/**
 * A space's page and its tab row, as they are drawn in the real shell (scenarios-space-day).
 * The page is one reading column in the middle of the sheet, at most 680px wide, with a 27px title; Home's
 * is the same column. On a phone a title that only repeats the bar right above it is not drawn, and is still
 * a heading for a screen reader. The selected tab is a soft filled pill with no line under it, "+" follows the
 * last tab, the Calendar has a calendar's icon, and no rule stands between the title and its tabs.
 * An app tab's "×" stands beside it from md up and hides the tab for its reader; on a phone the row has
 * no "×" and the menu hides it; either way the menu shows it again.
 */
const COLUMN_MAX = 680;

async function thePageIsOneReadingColumn({ page, url, viewport }) {
  for (const [what, query] of [['a space', '&tab=page&node=rel'], ['Home', '&tab=page&node=root']]) {
    await page.goto(`${url('space-day')}${query}`);
    await page.getByTestId('page-text').waitFor();
    await settled(page);
    const m = await page.evaluate(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width, height: b.height }; };
      const text = document.querySelector('[data-testid="page-text"]');
      const css = getComputedStyle(text);
      const title = text.querySelector('.page-h1');
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 14;
      const b = text.getBoundingClientRect();
      let pane = text.parentElement;
      while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
      const left = pane.getBoundingClientRect().left;
      return {
        room: { left, right: left + pane.clientWidth }, // without a scrollbar that takes width
        left: b.left + parseFloat(css.paddingLeft), right: b.right - parseFloat(css.paddingRight),
        title: { ...box(title), size: parseFloat(getComputedStyle(title).fontSize) / rem, role: title.tagName, text: title.textContent },
        bar: document.querySelector('[data-testid="breadcrumb-current"]').textContent,
        heading: parseFloat(getComputedStyle(text.querySelector('.page-h2')).fontSize) / rem,
      };
    });
    const width = m.right - m.left;
    if (viewport.width < 768) {
      assert.ok(Math.abs(m.left - m.room.left - 16) <= 4 && Math.abs(m.room.right - m.right - 16) <= 4, `${what}: the page keeps ${Math.round(m.left - m.room.left)}px and ${Math.round(m.room.right - m.right)}px beside it on a phone`);
      assert.equal(m.title.text, m.bar, 'the scenario no longer repeats the bar in its title');
      assert.ok(m.title.width <= 1 && m.title.height <= 1, `${what}: "${m.title.text}" is drawn under the bar that already says it`);
    } else {
      assert.ok(width <= COLUMN_MAX + 0.5 && width >= COLUMN_MAX - 60, `${what}: the page is ${Math.round(width)}px wide, not about ${COLUMN_MAX}px`);
      const off = (m.left + m.right) / 2 - (m.room.left + m.room.right) / 2;
      assert.ok(Math.abs(off) <= 8, `${what}: the page is ${Math.round(off)}px off the middle of the sheet`);
      assert.ok(Math.abs(m.title.size - 27) < 0.5, `${what}: the title is ${m.title.size.toFixed(1)}px, not 27px`);
    }
    assert.ok(m.heading <= 17, `${what}: a heading in the page is ${m.heading.toFixed(1)}px`);
  }
}

async function theSelectedTabIsAPill({ page, url }) {
  await page.goto(`${url('space-day')}&tab=chat&node=rel`);
  const list = page.getByRole('tablist', { name: 'Page tabs' });
  await list.waitFor();
  await page.getByTestId('node-tab-add').waitFor();
  await settled(page);
  const m = await page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height }; };
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const menu = document.querySelector('[data-testid="node-tab-menu"]') ?? document.querySelector('[aria-label="Tab options"]');
    const pill = (tab) => getComputedStyle(tab.querySelector('[data-testid="node-tab-pill"]') ?? tab.firstElementChild ?? tab);
    const drawn = (c) => !/^(rgba\(.*, 0\)|transparent)$/.test(c);
    const selected = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
    const row = document.querySelector('[data-testid="node-tab-row"]');
    const bar = document.querySelector('[data-testid="office-header-bar"]');
    return {
      names: tabs.map((t) => t.textContent),
      fills: tabs.map((t) => drawn(pill(t).backgroundColor)),
      line: [selected, selected.firstElementChild].filter(Boolean).some((el) => parseFloat(getComputedStyle(el).borderBottomWidth) > 0 && drawn(getComputedStyle(el).borderBottomColor)),
      radius: parseFloat(pill(selected).borderTopLeftRadius),
      gap: (menu ? box(menu).left : box(document.querySelector('[data-testid="node-tab-add"]')).left) - Math.max(box(tabs[tabs.length - 1]).right, ...[...document.querySelectorAll('[data-testid^="node-tab-hide-"]')].map((x) => box(x).right)),
      calendar: tabs.find((t) => t.textContent === 'Calendar').querySelector('svg').getAttribute('class'),
      rule: row.dataset.inHeader === 'false' && parseFloat(getComputedStyle(bar).borderBottomWidth) > 0 && drawn(getComputedStyle(bar).borderBottomColor),
    };
  });
  assert.deepEqual(m.names, ['Page', 'Chat', 'Calendar']);
  assert.deepEqual(m.fills, [false, true, false], 'the selected tab, and only it, has a fill');
  assert.ok(!m.line, 'the selected tab has a line under it');
  assert.ok(m.radius >= 8, `the pill's corner is ${m.radius}px`);
  assert.ok(m.gap >= 0 && m.gap <= 8, `the controls after the tabs start ${Math.round(m.gap)}px after the last one`);
  assert.match(m.calendar, /calendar/, 'the Calendar\'s tab has another app\'s icon');
  assert.ok(!m.rule, 'a rule stands between the title and its tabs');
}

const CALENDAR = 'app:net.avarok.calendar';
// By attribute: while a menu is open the row is hidden from the accessibility tree, and is still drawn.
const tabNames = async (page) => (await page.locator('[role="tab"]').allInnerTexts()).map((name) => name.trim());

async function anAppTabClosesForItsReader({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=chat&node=rel`);
  const tab = page.getByTestId(`node-tab-${CALENDAR}`);
  await tab.waitFor();
  await settled(page);
  const close = page.getByTestId(`node-tab-hide-${CALENDAR}`);
  assert.equal(await page.locator('[role="tab"] [data-testid^="node-tab-hide-"]').count(), 0, 'a close control stands inside a tab');
  assert.equal(await page.locator('[data-testid="node-tab-hide-content"], [data-testid="node-tab-hide-chat"]').count(), 0, 'Page or Chat can be closed');
  if (viewport.width >= 768) {
    const [t, x] = [await tab.boundingBox(), await close.boundingBox()];
    assert.ok(x !== null, 'the "×" is not drawn');
    assert.ok(x.x >= t.x + t.width - 0.5 && x.x <= t.x + t.width + 2, `the "×" starts ${Math.round(x.x - t.x - t.width)}px from its tab's end`);
    assert.ok(x.width >= 24 && x.height >= 24, `the "×" is ${x.width}x${x.height}, under 24px`);
    const label = await tab.locator('[data-testid="node-tab-pill"]').boundingBox();
    assert.ok(x.x + x.width / 2 - 11 >= label.x + label.width - 0.5, 'the "×" is drawn over its tab\'s pill');
    await close.click();
  } else {
    assert.ok(!(await close.isVisible()), 'a phone\'s row has a "×"');
    await tab.click();
    await page.getByTestId('office-more').click();
    const hide = page.getByRole('menuitem', { name: 'Hide the Calendar tab for me' });
    await settled(page);
    assert.ok((await hide.boundingBox()).height >= 44, 'the row that hides is under 44px');
    await hide.click();
  }
  await tab.waitFor({ state: 'detached' });
  assert.deepEqual(await tabNames(page), ['Page', 'Chat']);
  await page.getByTestId('office-more').click();
  const show = page.getByRole('menuitem', { name: 'Show the Calendar tab' });
  await settled(page);
  assert.ok((await show.boundingBox()).height >= 44, 'the row that shows it again is under 44px');
  await show.click();
  await tab.waitFor();
  assert.deepEqual(await tabNames(page), ['Page', 'Chat', 'Calendar']);
}
anAppTabClosesForItsReader.colourBlind = true;

export const PAGE_AND_TAB_CHECKS = { thePageIsOneReadingColumn, theSelectedTabIsAPill, anAppTabClosesForItsReader, ...EDIT_PAGE_CHECKS };
