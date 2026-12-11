import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * A space's chat is mostly conversation. At 1280 by 800 the message list had 340px: five bars stood
 * above it and three rows below. Measured in the real shell (scenarios-space-day), by bounding box:
 * the list keeps at least 500px of an 800px window, nothing but the space's bar and its tabs stands
 * between the app's bar and the first message, and the composer is one line until someone types more.
 * On a phone, with the tabs on their own row, the list keeps at least half the screen.
 *
 * The space has one "⋯", in its bar, with the call buttons beside it; the row under it is only tabs
 * and "+", so on a phone every tab is whole. Edit and the open tab's own actions are rows of that menu.
 */
const MIN_LIST_PX = { 1280: 500, 390: 422 };
const ONE_LINE_PX = 60;

const measure = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
  const list = document.querySelector('[data-testid="group-chat-view"]');
  const input = document.querySelector('[data-testid="chat-composer"] textarea');
  const tabs = document.querySelector('[data-testid="node-tab-row"]');
  return { list: list && box(list), input: input && box(input), tabs: tabs && box(tabs), bars: document.querySelectorAll('[data-testid="node-chat-header"], [data-testid^="chat-tab-"]').length };
};

async function theListHasTheScreen({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=chat`);
  await page.getByText('I pulled the memory graphs.', { exact: false }).waitFor();
  await settled(page);
  const m = await page.evaluate(measure);
  assert.ok(m.list && m.input && m.tabs, 'the space chat did not mount its list, composer and tabs');
  assert.equal(m.bars, 0, `${m.bars} bar(s) of the chat's own stand above the messages`);
  const min = MIN_LIST_PX[viewport.width];
  assert.ok(m.list.height >= min, `the message list is ${Math.round(m.list.height)}px tall at ${viewport.width}px, under ${min}px`);
  assert.ok(m.list.top - m.tabs.bottom <= 1, `${Math.round(m.list.top - m.tabs.bottom)}px stand between the tabs and the message list`);
  assert.ok(m.input.height <= ONE_LINE_PX, `the empty composer is ${Math.round(m.input.height)}px tall, more than one line`);
}


const chrome = () => {
  const q = (sel) => [...document.querySelectorAll(sel)];
  const row = document.querySelector('[data-testid="node-tab-row"]');
  const scroller = document.querySelector('[data-testid="node-tab-scroller"]').getBoundingClientRect();
  return {
    menus: q('[aria-haspopup="menu"]').filter((b) => /more actions|tab options/i.test(b.getAttribute('aria-label') ?? '')).map((b) => b.getAttribute('data-testid')),
    rowButtons: q('[data-testid="node-tab-row"] button:not([role="tab"])').map((b) => b.getAttribute('aria-label')),
    callsInBar: q('[data-testid="office-header-actions"] [data-testid="office-header-calls"] button').length,
    barButtons: q('[data-testid="office-header-actions"] > button, [data-testid="office-header-actions"] > * > button').length,
    cutTabs: q('[data-testid="node-tab-row"] [role="tab"]').filter((t) => { const b = t.getBoundingClientRect(); return b.right > scroller.right + 0.5 || b.left < scroller.left - 0.5; }).map((t) => t.textContent),
    rowInHeader: row.dataset.inHeader,
  };
};

async function theSpaceHasOneMenu({ page, url }) {
  await page.goto(`${url('space-day')}&tab=calendar`);
  await page.getByTestId('node-tab-row').waitFor();
  await settled(page);
  const c = await page.evaluate(chrome);
  assert.deepEqual(c.menus, ['office-more'], `the space draws these menus: ${c.menus.join(', ')}`);
  assert.deepEqual(c.rowButtons, ['Add a tab'], `the tab row holds more than tabs and "+": ${c.rowButtons.join(', ')}`);
  assert.ok(c.callsInBar >= 1, 'the call buttons are not in the space\'s bar');
  assert.deepEqual(c.cutTabs, [], `these tabs are cut off: ${c.cutTabs.join(', ')}`);
  await page.getByTestId('office-more').click();
  const rows = await page.getByRole('menuitem').allTextContents();
  assert.equal(rows[0], 'Edit', `the menu starts with ${rows[0]}, not Edit`);
  assert.ok(rows.some((r) => /^Move Calendar left/.test(r)), `the open tab's actions are not in the menu: ${rows.join(' | ')}`);
}

/**
 * The sidebar reads top to bottom as where you can go: Home and Files, then the spaces, then people.
 * No heading is in capitals, none is "Hierarchy", and there is no section for a list with nothing in it.
 */
async function theSidebarStartsWithHomeAndFiles({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=chat`);
  if (viewport.width < 600) await page.getByTestId('sidebar-toggle').click();
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
  await nav.getByTestId('sidebar-home').waitFor();
  await settled(page);
  const read = await nav.evaluate((el) => ({
    first: [...el.querySelectorAll('button')].slice(0, 2).map((b) => b.textContent.trim()),
    headings: [...el.querySelectorAll('[data-sidebar="group-label"]')].map((h) => h.textContent.trim()).filter(Boolean),
    text: el.innerText,
    small: [...el.querySelectorAll('[data-testid="sidebar-home"], [data-testid="file-manager-button"]')].map((b) => Math.round(b.getBoundingClientRect().height)),
  }));
  assert.deepEqual(read.first, ['Home', 'Files'], `the sidebar starts with ${read.first.join(', ')}`);
  const shouting = read.headings.filter((h) => h.length > 1 && h === h.toUpperCase());
  assert.deepEqual(shouting, [], `headings in capitals: ${shouting.join(', ')}`);
  assert.ok(read.headings.includes('Spaces') && !/hierarchy/i.test(read.text), `the tree is headed ${read.headings[0]}`);
  assert.ok(!/No downloaded files|admin settings/i.test(read.text), 'a section with nothing in it, or the admin section, is still in the sidebar');
  if (viewport.width < 600) assert.ok(read.small.every((h) => h >= 44), `Home and Files are ${read.small.join(' and ')}px tall on a phone`);
}

export const SPACE_CHAT_CHECKS = { theListHasTheScreen, theSpaceHasOneMenu, theSidebarStartsWithHomeAndFiles };
