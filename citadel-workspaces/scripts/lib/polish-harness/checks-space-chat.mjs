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
 * and "+", so on a phone every tab is whole. The open tab's own actions are rows of that menu; Edit Page is at the row's end (checks-edit-page).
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
  const composer = await page.evaluate(() => ({ buttons: [...document.querySelectorAll('[data-testid="chat-composer"] button')].map((b) => b.getAttribute('aria-label')), placeholder: document.querySelector('[data-testid="chat-composer"] textarea').placeholder }));
  assert.deepEqual(composer.buttons, ['Add to the message', 'Send message'], `beside the message box: ${composer.buttons.join(', ')}`);
  assert.equal(composer.placeholder, 'Message Platform reliability');
}


const chrome = () => {
  const q = (sel) => [...document.querySelectorAll(sel)];
  const row = document.querySelector('[data-testid="node-tab-row"]');
  const scroller = document.querySelector('[data-testid="node-tab-scroller"]').getBoundingClientRect();
  return {
    menus: q('[aria-haspopup="menu"]').filter((b) => /more actions|tab options/i.test(b.getAttribute('aria-label') ?? '')).map((b) => b.getAttribute('data-testid')),
    // A tab's own "×" is part of that tab, not something else in the row.
    rowButtons: q('[data-testid="node-tab-row"] button:not([role="tab"]):not([data-testid^="node-tab-hide-"])').map((b) => b.getAttribute('aria-label')),
    callsInBar: q('[data-testid="office-header-actions"] [data-testid="office-header-calls"] button').length,
    barButtons: q('[data-testid="office-header-actions"] > button, [data-testid="office-header-actions"] > * > button').length,
    cutTabs: q('[data-testid="node-tab-row"] [role="tab"]').filter((t) => { const b = t.getBoundingClientRect(); return b.right > scroller.right + 0.5 || b.left < scroller.left - 0.5; }).map((t) => t.textContent),
    rowInHeader: row.dataset.inHeader,
  };
};

async function theSpaceHasOneMenu({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=calendar`);
  await page.getByTestId('node-tab-row').waitFor();
  await settled(page);
  const c = await page.evaluate(chrome);
  assert.deepEqual(c.menus, ['office-more'], `the space draws these menus: ${c.menus.join(', ')}`);
  assert.deepEqual(c.rowButtons, ['Open apps', 'Show Calendar full screen'], `the tab row holds more than tabs, "+" and full screen: ${c.rowButtons.join(', ')}`);
  // A phone draws them only once there is someone to call (nobody is connected here).
  if (viewport.width >= 600) assert.ok(c.callsInBar >= 1, 'the call buttons are not in the space\'s bar');
  assert.deepEqual(c.cutTabs, [], `these tabs are cut off: ${c.cutTabs.join(', ')}`);
  await page.getByTestId('office-more').click();
  const rows = await page.getByRole('menuitem').allTextContents();
  assert.equal(rows[0], 'Share Platform reliability', `the menu starts with ${rows[0]}, not Share`);
  assert.ok(!rows.includes('Edit'), 'Edit is in the menu as well as at the end of the tab row');
  assert.ok(rows.some((r) => /^Move Calendar left/.test(r)), `the open tab's actions are not in the menu: ${rows.join(' | ')}`);
}

/**
 * The sidebar reads top to bottom as where you can go: Home and Apps, then the spaces, the members and the
 * conversations, and Files last (owner, 2026-12-14), with this device's recent files hanging under it.
 * No heading is in capitals, none is "Hierarchy", and there is no section for a list with nothing in it.
 */
async function theSidebarReadsHomeAppsSpacesPeopleFiles({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=chat`);
  if (viewport.width < 600) await page.getByTestId('sidebar-toggle').click();
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
  await nav.getByTestId('sidebar-home').waitFor();
  await settled(page);
  const read = await nav.evaluate((el) => ({
    first: [...el.querySelectorAll('button')].slice(0, 2).map((b) => b.textContent.trim()),
    order: [...el.querySelectorAll('[data-testid="sidebar-home"], [data-testid="sidebar-apps"], [data-sidebar="group-label"], [data-testid="file-manager-button"]')]
      .map((n) => n.textContent.trim()).filter((t) => ['Home', 'Apps', 'Spaces', 'Members', 'Conversations', 'Files'].includes(t)),
    headings: [...el.querySelectorAll('[data-sidebar="group-label"]')].map((h) => h.textContent.trim()).filter(Boolean),
    text: el.innerText,
    small: [...el.querySelectorAll('[data-testid="sidebar-home"], [data-testid="sidebar-apps"], [data-testid="file-manager-button"]')].map((b) => Math.round(b.getBoundingClientRect().height)),
  }));
  assert.deepEqual(read.first, ['Home', 'Apps'], `the sidebar starts with ${read.first.join(', ')}`);
  assert.deepEqual(read.order, ['Home', 'Apps', 'Spaces', 'Members', 'Conversations', 'Files'], `the sidebar reads ${read.order.join(', ')}`);
  const shouting = read.headings.filter((h) => h.length > 1 && h === h.toUpperCase());
  assert.deepEqual(shouting, [], `headings in capitals: ${shouting.join(', ')}`);
  assert.ok(read.headings.includes('Spaces') && !/hierarchy/i.test(read.text), `the tree is headed ${read.headings[0]}`);
  assert.ok(!/No downloaded files|admin settings/i.test(read.text), 'a section with nothing in it, or the admin section, is still in the sidebar');
  if (viewport.width < 600) assert.ok(read.small.every((h) => h >= 44), `Home, Apps and Files are ${read.small.join(', ')}px tall on a phone`);
  await nav.getByText('Jonas Abel').first().waitFor();
  // People: a mark for the owner and the administrators only; then the conversations that are nobody's row, with their unread.
  const people = await nav.evaluate((el) => ({
    marks: [...el.querySelectorAll('[data-role]')].map((m) => m.dataset.role),
    group: el.querySelector('[data-testid="group-name"]')?.closest('li')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    shouting: [...el.querySelectorAll('*')].filter((n) => n.children.length === 0 && n.textContent.trim().length > 1 && getComputedStyle(n).textTransform === 'uppercase').map((n) => n.textContent.trim()),
  }));
  assert.deepEqual([...new Set(people.marks)].sort(), ['admin', 'owner'], `role marks in the sidebar: ${people.marks.join(', ')}`);
  assert.ok(people.group !== null && /^Design sync 2/.test(people.group), `the Conversations section shows ${people.group}`);
  assert.deepEqual(people.shouting, [], `text set in capitals: ${people.shouting.join(', ')}`);
  if (viewport.width < 600) {
    const heading = await page.getByTestId('drawer-workspace-name').innerText();
    assert.ok(heading.includes('Tidewater Labs'), `the drawer's heading reads "${heading}"`);
  }
}

/**
 * One search, in the top bar: a field in the middle on a desktop, a 44px button on a phone, covering
 * nothing beside it. Open, it finds a space as it is typed; on a phone it is the whole screen, its
 * field is 16px (no zoom on focus), every result is a touch target and nothing scrolls sideways.
 */
async function searchIsInTheTopBar({ page, url, viewport }) {
  await page.goto(`${url('space-day')}&tab=chat`);
  const button = page.getByTestId('top-bar-search');
  await button.waitFor();
  await settled(page);
  const phone = viewport.width < 600;
  const bar = await page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
    const header = document.querySelector('header[data-surface="topbar"]');
    return { search: box(document.querySelector('[data-testid="top-bar-search"]')), others: [...header.querySelectorAll('button')].filter((b) => b.dataset.testid !== 'top-bar-search').map(box) };
  });
  const hit = bar.others.find((o) => o.left < bar.search.right - 0.5 && bar.search.left < o.right - 0.5 && o.top < bar.search.bottom - 0.5 && bar.search.top < o.bottom - 0.5);
  assert.equal(hit, undefined, 'the search button covers another control of the top bar');
  if (phone) assert.ok(bar.search.width >= 43.5 && bar.search.height >= 43.5, `the search button is ${Math.round(bar.search.width)}x${Math.round(bar.search.height)} on a phone`);
  else assert.ok(bar.search.width >= 240 && Math.abs((bar.search.left + bar.search.right) / 2 - viewport.width / 2) <= 1, `the search field is ${Math.round(bar.search.width)}px wide and centred on ${Math.round((bar.search.left + bar.search.right) / 2)}, not on the window's middle (${viewport.width / 2})`);
  await button.click();
  const input = page.getByTestId('search-input');
  await input.fill('rel');
  await page.getByRole('option', { name: /Release train/ }).waitFor();
  await settled(page);
  const m = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="search-dialog"]').getBoundingClientRect();
    return {
      dialog: { left: d.left, top: d.top, width: d.width, height: d.height }, font: parseFloat(getComputedStyle(document.querySelector('[data-testid="search-input"]')).fontSize),
      rows: [...document.querySelectorAll('[role="option"]')].map((o) => o.getBoundingClientRect().height), sideways: document.documentElement.scrollWidth > innerWidth + 0.5,
      text: document.querySelector('[data-testid="search-dialog"]').innerText, radius: getComputedStyle(document.querySelector('[data-testid="search-dialog"]')).borderTopLeftRadius,
      scrim: getComputedStyle(document.querySelector('[data-surface="scrim"]') ?? document.body).backgroundColor,
    };
  });
  assert.ok(m.font >= 16, `the search field's text is ${m.font}px`);
  assert.ok(!m.sideways, 'the page scrolls sideways with search open');
  // The scrim keeps your place: the page shows through it (the material's own scrim, at most .6 opaque).
  const alpha = Number((m.scrim.match(/[\d.]+\)$/) ?? ['1)'])[0].slice(0, -1));
  assert.ok(m.scrim.startsWith('rgba') && alpha <= 0.6, `the scrim behind a dialog is ${m.scrim}`);
  assert.ok(!/message/i.test(m.text.replace(/Open messages/g, '')), 'search speaks of messages it cannot search');
  if (phone) {
    assert.ok(m.dialog.left <= 0.5 && m.dialog.top <= 0.5 && m.dialog.width >= viewport.width - 0.5 && m.dialog.height >= viewport.height - 0.5, `search is ${Math.round(m.dialog.width)}x${Math.round(m.dialog.height)} on a phone, not the whole screen`);
    assert.equal(m.radius, '0px', `full-screen search has ${m.radius} corners, with the scrim showing behind them`);
    assert.ok(m.rows.every((h) => h >= 43.5), `a result is ${Math.round(Math.min(...m.rows))}px tall on a phone`);
  } else assert.ok(m.dialog.left >= 0 && m.dialog.left + m.dialog.width <= viewport.width && m.dialog.top + m.dialog.height <= viewport.height, 'the search panel leaves the window');
}

export const SPACE_CHAT_CHECKS = { theListHasTheScreen, theSpaceHasOneMenu, theSidebarReadsHomeAppsSpacesPeopleFiles, searchIsInTheTopBar };
