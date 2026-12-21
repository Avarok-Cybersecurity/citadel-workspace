/**
 * "Upgrade plan" for a Free workspace (owner, 2026-12-20: desktop and mobile perfect): the plan
 * picker and the Plan row of Settings, in every engine, at 390px and desktop, light and dark.
 *
 * Measured geometrically, not by visibility: the dialog fits the viewport and never scrolls
 * sideways; the plan cards, the interval choice, every stepper and the total sit inside it and
 * collide with no sibling; nothing a person reads is truncated; Cancel and Continue are 44px
 * targets inside the dialog; and axe finds nothing serious, with Business chosen too (its extra
 * stepper is the tallest form). The Plan row shows Upgrade on Free and Manage on a paid plan, the
 * button beside the sentence, never over it.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const MIN_TARGET = 44;
const EDGE = 0.5;
const inside = (inner, outer) => inner.x >= outer.x - EDGE && inner.x + inner.width <= outer.x + outer.width + EDGE
  && inner.y >= outer.y - EDGE && inner.y + inner.height <= outer.y + outer.height + EDGE;
const withinWidth = (inner, outer) => inner.x >= outer.x - EDGE && inner.x + inner.width <= outer.x + outer.width + EDGE;
const overlap = (a, b) => a.x < b.x + b.width - EDGE && b.x < a.x + a.width - EDGE && a.y < b.y + b.height - EDGE && b.y < a.y + a.height - EDGE;

async function boxOf(locator, what) {
  const box = await locator.boundingBox();
  assert.ok(box !== null, `${what} is not drawn`);
  return box;
}

/** No two of `named` boxes overlap. */
function noCollisions(named) {
  for (let i = 0; i < named.length; i += 1) {
    for (let j = i + 1; j < named.length; j += 1) {
      assert.ok(!overlap(named[i][1], named[j][1]), `${named[i][0]} ${JSON.stringify(named[i][1])} overlaps ${named[j][0]} ${JSON.stringify(named[j][1])}`);
    }
  }
}

/** Every text-bearing element under `selector` that is clipped (its content wider than its box). */
async function truncated(page, selector) {
  return page.evaluate((sel) => [...document.querySelectorAll(`${sel} button, ${sel} label, ${sel} dt, ${sel} dd, ${sel} p, ${sel} h2`)]
    .filter((el) => el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible')
    .map((el) => el.textContent.trim().slice(0, 40)), selector);
}

async function axe(page) {
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(WCAG).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
}

/** The picker as it stands now: every part inside the dialog, no collisions, no clipping, 44px answers. */
async function pickerFits(page, viewport, tier) {
  const dialogLocator = page.getByTestId('upgrade-plan-dialog');
  const dialog = await boxOf(dialogLocator, 'the upgrade dialog');
  assert.ok(inside(dialog, { x: 0, y: 0, ...viewport }), `the dialog ${JSON.stringify(dialog)} leaves the ${viewport.width}px viewport`);
  const sideways = await dialogLocator.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(sideways <= 0, `the dialog scrolls sideways by ${sideways}px`);
  const pageSideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(pageSideways <= 0, `the page scrolls sideways by ${pageSideways}px`);

  const cards = [['the Team card', await boxOf(page.getByTestId('plan-team'), 'the Team card')], ['the Business card', await boxOf(page.getByTestId('plan-business'), 'the Business card')]];
  assert.equal(await page.getByTestId('plan-free').count(), 0, 'the picker offers the Free plan');
  const intervals = [['Monthly', await boxOf(page.getByTestId('interval-month'), 'Monthly')], ['Yearly', await boxOf(page.getByTestId('interval-year'), 'Yearly')]];
  const steppers = [];
  for (const id of ['plan-seats', 'plan-storage', 'plan-link-packs', ...(tier === 'business' ? ['plan-chat-document-packs'] : [])]) {
    steppers.push([id, await boxOf(page.getByTestId(id).first(), id)]);
  }
  const total = ['the total', await boxOf(page.getByTestId('plan-total'), 'the total')];
  for (const [what, box] of [...cards, ...intervals, ...steppers, total]) {
    assert.ok(withinWidth(box, dialog), `${what} ${JSON.stringify(box)} leaves the dialog's width ${JSON.stringify(dialog)}`);
  }
  noCollisions(cards);
  noCollisions(intervals);
  noCollisions([...steppers, total]);

  const clipped = await truncated(page, '[data-testid="upgrade-plan-dialog"]');
  assert.deepEqual(clipped, [], `clipped text in the picker: ${clipped.join(' | ')}`);

  const answers = [];
  for (const [what, locator] of [['Cancel', dialogLocator.getByRole('button', { name: 'Cancel' })], ['Continue to payment', page.getByTestId('upgrade-continue')]]) {
    await locator.scrollIntoViewIfNeeded();
    const visible = await boxOf(dialogLocator, 'the upgrade dialog');
    const box = await boxOf(locator, what);
    assert.ok(box.height >= MIN_TARGET - EDGE, `${what} is ${box.height}px tall (needs ${MIN_TARGET})`);
    assert.ok(inside(box, visible), `${what} ${JSON.stringify(box)} leaves the dialog ${JSON.stringify(visible)}`);
    answers.push([what, box]);
  }
  noCollisions(answers);
}

async function theUpgradePickerFitsOnEveryScreen({ page, url, viewport }) {
  await page.goto(url('upgrade-plan'));
  await page.getByTestId('plan-team').waitFor({ state: 'visible' });
  await settled(page);
  await pickerFits(page, viewport, 'team');
  await axe(page);

  // Business sells one more add-on: the tallest form the picker draws.
  await page.getByTestId('plan-business').click();
  await page.getByTestId('plan-chat-document-packs').first().waitFor({ state: 'visible' });
  await settled(page);
  await pickerFits(page, viewport, 'business');
  await axe(page);
}

/** The Plan row for `scenario`: `button` drawn (and `absent` not), beside the sentence, a target its size. */
async function planRow(page, url, viewport, scenario, button, absent) {
  await page.goto(url(scenario));
  const shown = page.getByRole('button', { name: button });
  await shown.waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await page.getByRole('button', { name: absent }).count(), 0, `${scenario} also draws "${absent}"`);
  const row = await boxOf(page.getByTestId('settings-billing'), 'the Plan row');
  const text = await boxOf(page.getByTestId('settings-billing-plan'), 'the plan sentence');
  const box = await boxOf(shown, button);
  assert.ok(inside(box, row) && inside(text, row), `the row's parts leave it: ${JSON.stringify({ row, text, box })}`);
  assert.ok(!overlap(box, text), `"${button}" ${JSON.stringify(box)} covers the plan sentence ${JSON.stringify(text)}`);
  const floor = viewport.width < 768 ? MIN_TARGET : 36;
  assert.ok(box.height >= floor - EDGE, `"${button}" is ${box.height}px tall at ${viewport.width}px (needs ${floor})`);
  const clipped = await truncated(page, '[data-testid="settings-billing"]');
  assert.deepEqual(clipped, [], `clipped text in the Plan row: ${clipped.join(' | ')}`);
}

async function freeOffersUpgradeAndPaidOffersManage({ page, url, viewport }) {
  await planRow(page, url, viewport, 'plan-row-free', 'Upgrade plan', 'Manage subscription');
  await planRow(page, url, viewport, 'plan-row-paid', 'Manage subscription', 'Upgrade plan');
}

export const UPGRADE_PLAN_CHECKS = { theUpgradePickerFitsOnEveryScreen, freeOffersUpgradeAndPaidOffersManage };
