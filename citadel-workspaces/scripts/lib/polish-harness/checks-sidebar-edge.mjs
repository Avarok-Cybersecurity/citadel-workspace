/**
 * The sidebar is calm: quiet headings with one right edge, a selected row said without an outline, one
 * control beside Members, and on a phone every section in sight when the drawer opens.
 */
import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { settled } from './checks-controls.mjs';

/** use-mobile.tsx MOBILE_BREAKPOINT: below it the sidebar is a drawer and shows one member fewer. */
export const PHONE = 768;
const HEADINGS = '[data-testid="sidebar-heading"]';

async function openSidebar(page, url, query, viewport) {
  await page.goto(url('space-day') + query);
  if (viewport.width < PHONE) await page.getByTestId('sidebar-toggle').click();
  await page.locator(HEADINGS).first().waitFor({ state: 'visible' });
  await page.getByTestId('members-view-all').waitFor({ state: 'visible' });
  await settled(page);
}

/** What a design token draws as, read from an element painted with it. */
const paint = (page, token) => page.evaluate((name) => {
  const probe = document.createElement('i');
  probe.style.color = `hsl(var(--${name}))`;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}, token);

/** The middle of whatever ends each heading and each row that ends in a control. */
const endings = (page) => page.evaluate((headings) => {
  const middle = (el) => { const box = el.getBoundingClientRect(); return box.left + box.width / 2; };
  const drawn = (el) => Number(getComputedStyle(el).opacity) > 0;
  const last = (nodes) => [...nodes].filter(drawn).sort((a, b) => middle(b) - middle(a))[0];
  const out = {};
  for (const heading of document.querySelectorAll(headings)) {
    const end = last(heading.querySelectorAll('button'));
    if (end) out[`heading ${heading.textContent}`] = middle(end);
  }
  for (const row of document.querySelectorAll('[data-testid^="tree-node-"][role="treeitem"]')) {
    const end = last(row.querySelectorAll('button'));
    if (end) out[row.dataset.testid] = middle(end);
  }
  for (const end of document.querySelectorAll('[data-testid^="member-menu-"], [data-testid="member-actions-slot"], [data-testid^="peer-row-menu-"]')) out[end.dataset.testid] = middle(end);
  return out;
}, HEADINGS);

/** Rows that must end in a control before "one edge" means anything: one fewer on a phone, which shows one member fewer. */
const enoughRows = (viewport) => (viewport.width < PHONE ? 7 : 8);

function oneEdge(ends, at, viewport) {
  const all = Object.values(ends);
  assert.ok(all.length >= enoughRows(viewport), `${at}: only ${all.length} rows end in a control: ${JSON.stringify(ends)}`);
  assert.ok(Math.max(...all) - Math.min(...all) <= 0.6, `${at}: what ends the rows does not share one edge: ${JSON.stringify(ends)}`);
}

/** Headings and rows end in one column, with a mouse and under a finger. */
async function everythingEndsOnOneEdge({ page, url, viewport }) {
  for (const query of ['&tab=page&node=root', '&tab=chat&node=rel']) {
    await openSidebar(page, url, query, viewport);
    oneEdge(await endings(page), query, viewport);
  }
  if (page.context().browser().browserType().name() !== 'chromium') return;
  const touch = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const finger = await touch.newPage();
    await openSidebar(finger, url, '&tab=page&node=root', viewport);
    oneEdge(await endings(finger), 'under a finger', viewport);
  } finally { await touch.close(); }
}

/** Headings in the muted colour; the row you are on by fill, weight and icon, with no line round it. */
async function theSidebarIsQuiet({ page, url, viewport }) {
  await openSidebar(page, url, '&tab=page&node=root', viewport);
  const muted = await paint(page, 'muted-foreground');
  const accent = await paint(page, 'primary-accent');
  const headings = await page.locator(`${HEADINGS} [data-sidebar="group-label"]`).evaluateAll((els) => els.map((el) => [el.textContent, getComputedStyle(el).color]));
  assert.ok(headings.length >= 3, `only ${headings.length} headings`);
  for (const [words, colour] of headings) assert.equal(colour, muted, `"${words}" is ${colour}, not the muted ${muted}`);
  const look = (testId) => page.getByTestId(testId).evaluate((el) => {
    const s = getComputedStyle(el);
    return { fill: s.backgroundColor, shadow: s.boxShadow, border: s.borderTopWidth, weight: Number(s.fontWeight), icon: getComputedStyle(el.querySelector('svg')).color };
  });
  const here = await look('sidebar-home');
  const idle = await look('file-manager-button');
  assert.notEqual(here.fill, idle.fill, 'the row you are on has no fill of its own');
  assert.equal(here.shadow, 'none', `the row you are on is outlined: ${here.shadow}`);
  assert.equal(here.border, '0px', 'the row you are on is bordered');
  assert.ok(here.weight >= 600 && idle.weight < 600, `weights: ${here.weight} on the page, ${idle.weight} elsewhere`);
  assert.equal(here.icon, accent, `the icon of the row you are on is ${here.icon}, not the accent ${accent}`);
  assert.notEqual(idle.icon, accent, 'every icon is in the accent colour, so it marks nothing');
}

/** One button beside Members; the keyboard opens it, and each way in is there, as tall as a finger needs. */
async function membersHasOneQuietControl({ page, url, viewport }) {
  await openSidebar(page, url, '&tab=page&node=root', viewport);
  const heading = page.locator(HEADINGS).filter({ hasText: 'Members' });
  assert.equal(await heading.getByRole('button').count(), 1, 'Members has more than one button');
  await heading.getByRole('button').focus();
  await page.keyboard.press('Enter');
  const rows = page.getByRole('menuitem');
  await rows.first().waitFor({ state: 'visible' });
  assert.deepEqual(await rows.evaluateAll((els) => els.map((el) => el.dataset.testid)), ['invite-people-button', 'add-member-button', 'find-people-button']);
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  for (const height of await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
    assert.ok(height >= (touch ? 43.5 : 24), `a way in is ${height}px tall`);
  }
  await page.keyboard.press('Escape');
}

/** Opening the drawer on an 844px phone shows the last section's heading, at home and inside a space. */
async function theDrawerReachesConversations({ page, url, viewport }) {
  if (viewport.width >= PHONE) return;
  await page.setViewportSize({ width: viewport.width, height: 844 });
  for (const query of ['&tab=page&node=root', '&tab=chat&node=rel']) {
    await openSidebar(page, url, query, viewport);
    const box = await page.locator(HEADINGS).filter({ hasText: 'Conversations' }).boundingBox();
    assert.ok(box !== null && box.y + box.height <= 844 - 6, `${query}: Conversations starts at ${Math.round(box?.y ?? 0)}px, below the first screen`);
  }
}

export const SIDEBAR_EDGE_CHECKS = { everythingEndsOnOneEdge, theSidebarIsQuiet, membersHasOneQuietControl, theDrawerReachesConversations };
