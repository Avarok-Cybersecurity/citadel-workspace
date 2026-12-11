import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { controlEdgesAreSeen } from './control-edges.mjs';

/**
 * The Calendar's home in a page (scenario `calendar-home`, scenarios-calendar-home.jsx): opening
 * it (in use, with its guide in the New button's menu; `fresh`, a calendar that holds nothing, with the
 * guide row shown open above it), and what every guide and showing check measures: no sideways
 * scroll, the calendar always in view below the guide, the guide's and the showing bar's targets at
 * least 44 by 44 px at every width (every target on a phone), every drawn control edge seen at 3:1
 * (control-edges.mjs), no control in a bar drawn over another, and axe finding nothing serious or
 * critical, measured at rest.
 */
export const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });

const CONTROLS = ['button', 'select', 'textarea', '[role="gridcell"]', 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"])', 'label:has(input[type="file"])'];
/**
 * On a phone, every control in the pane; with a mouse, the guide's and the showing bar's (the
 * month grid's chips are sized for a pointer there, as checks-calendar-panels.mjs measures them).
 */
const targets = (width, pane) => (width < 600 ? [pane] : ['calendar-guide', 'calendar-guide-slides', 'calendar-showing'])
  .flatMap((scope) => CONTROLS.map((t) => `[data-testid="${scope}"] ${t}`)).join(', ');

/** The bars whose controls sit side by side and wrap: none may be drawn over another (a sibling collision no overflow check sees). */
const BARS = ['calendar-toolbar', 'calendar-guide', 'calendar-guide-slides', 'calendar-showing'].map((t) => `[data-testid="${t}"] :is(button, h2, label)`).join(', ');

export async function home(page, url, viewport, { fresh = false } = {}) {
  await page.setViewportSize(viewport);
  await page.goto(`${url('calendar-home')}${fresh ? '&fresh=1' : ''}`);
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible' });
  if (fresh) {
    await page.getByTestId('calendar-guide').waitFor({ state: 'visible' });
    if (await page.getByTestId('calendar-guide').getAttribute('data-minimised') === 'true') await page.getByTestId('calendar-guide-minimise').click();
    await page.getByTestId('calendar-guide-tiles').waitFor({ state: 'visible' });
  } else await page.getByTestId('calendar-event-chip').first().waitFor({ state: 'visible' });
  await settled(page);
}

/** Starts one of the guide's tasks: from its square where the row is shown, else from the New button's menu. */
export async function startTask(page, task) {
  const tile = page.getByTestId(`calendar-guide-tile-${task}`);
  if (await tile.count() === 0) {
    await page.getByTestId('calendar-new').click();
    await tile.waitFor({ state: 'visible' });
  }
  await tile.click();
}

/** Folds the guide row away where one is shown (an empty calendar's); a calendar in use has none to fold. */
export async function foldGuide(page) {
  const toggle = page.getByTestId('calendar-guide-minimise');
  if (await toggle.count() > 0 && await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
}

/** `pane`: the pane measured, the page's Calendar unless a chat's (scenarios-calendar-chat.jsx) is named. */
export async function fitsAndReads(page, what, pane = 'calendar-pane') {
  await settled(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${what}: the page scrolls sideways by ${overflow}px`);
  const guides = page.locator('[data-testid="calendar-guide"], [data-testid="calendar-guide-slides"]');
  const guide = await guides.count() === 0 ? null : await guides.first().boundingBox();
  const tab = await page.getByTestId('calendar-tab').boundingBox();
  assert.ok(tab !== null && (guide === null || guide.y + guide.height <= tab.y), `${what}: the calendar is not below the guide`);
  const boxes = await page.locator(targets(page.viewportSize().width, pane)).evaluateAll((nodes) => nodes
    .filter((n) => n.getClientRects().length > 0 && !n.classList.contains('sr-only'))
    .map((n) => ({ id: n.getAttribute('data-testid') ?? n.getAttribute('aria-label') ?? (n.textContent || n.tagName).trim().slice(0, 40), ...n.getBoundingClientRect().toJSON() })));
  const small = boxes.filter((b) => b.width < 44 || b.height < 44).map((b) => `${b.id} ${Math.round(b.width)}x${Math.round(b.height)}`);
  assert.deepEqual(small, [], `${what}: targets under 44px: ${small.slice(0, 5).join('; ')}`);
  await controlEdgesAreSeen(page, `[data-testid="${pane}"]`, what);
  const collisions = await page.locator(BARS).evaluateAll((nodes) => {
    const shown = nodes.filter((n) => n.getClientRects().length > 0);
    const hits = [];
    shown.forEach((a, i) => shown.slice(i + 1).forEach((b) => {
      if (a.contains(b) || b.contains(a)) return;
      const r = a.getBoundingClientRect();
      const q = b.getBoundingClientRect();
      const w = Math.min(r.right, q.right) - Math.max(r.left, q.left);
      const h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
      if (w > 1 && h > 1) hits.push(`${(a.textContent || a.getAttribute('aria-label') || '').trim()} / ${(b.textContent || b.getAttribute('aria-label') || '').trim()}`);
    }));
    return hits;
  });
  assert.deepEqual(collisions, [], `${what}: controls drawn over each other`);
  const result = await new AxeBuilder({ page }).include(`[data-testid="${pane}"]`).analyze();
  const serious = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.deepEqual(serious.map((v) => `${v.id} at ${v.nodes[0]?.target}`), [], `${what}: axe`);
}

/** The slide show's step line and the page it shows, once it shows `page`. */
export async function onPage(page, id, step) {
  await page.locator(`[data-testid="calendar-guide-slides"][data-page="${id}"]`).waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await page.getByTestId('calendar-guide-step').textContent(), step, `on ${id}`);
}

export const choose = (page, value) => page.getByTestId(`calendar-guide-choice-${value}`).click();

/** The titles the agenda lists: every event the calendar shows across the month. */
export async function shownTitles(page) {
  const agenda = page.getByRole('button', { name: 'Agenda', exact: true });
  if (await agenda.getAttribute('aria-pressed') !== 'true') await agenda.click();
  await page.getByTestId('calendar-event-chip').first().waitFor({ state: 'visible', timeout: 5000 });
  return page.getByTestId('calendar-event-chip').evaluateAll((chips) => chips.map((c) => ({ label: c.getAttribute('aria-label') ?? '', tint: c.getAttribute('data-tint') })));
}
