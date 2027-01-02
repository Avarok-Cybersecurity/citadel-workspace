import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { BARS, LOOKS, forEveryStyle } from './start-bar-styles.mjs';

/**
 * Choosing a desktop's style: one dialog, two groups ("Look" and "Start bar"), each a picture of
 * itself, each chosen apart and at once, by pointer and by key, on a phone too; what is chosen is
 * kept, and a kept bar this build does not know is drawn as the first and left as it was. And a
 * phone's row: each of its buttons opens what the phone already had.
 */
const phoneOf = (viewport) => viewport.width < 768;
const desk = (page) => page.locator('[data-testid="desk"], [data-testid="desk-phone"]');
const drawn = (page) => page.evaluate(() => ({ look: document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]').dataset.look, bar: document.querySelector('.sb').dataset.bar, kept: document.documentElement.dataset.deskKeptBar }));

export async function openStyles(page, viewport) {
  if (phoneOf(viewport)) {
    await page.getByTestId('desk-start').click();
    await page.getByTestId('launcher-style').click();
  } else {
    // The ground, where no window stands: above the bar, at the left.
    const ground = await page.getByTestId('desk-backdrop').boundingBox();
    await page.mouse.click(ground.x + 300, ground.y + ground.height - 120, { button: 'right' });
    await page.getByTestId('desk-ground-style').click();
  }
  const picker = page.getByTestId('desk-style-picker');
  await picker.waitFor();
  await settled(page);
  return picker;
}
const choices = (picker, name) => picker.getByRole('radiogroup', { name, exact: true }).getByRole('radio').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.choice, on: el.getAttribute('aria-checked') === 'true', h: r.height, right: r.right, preview: el.querySelector('[data-testid^="look-preview-"]')?.getBoundingClientRect().width ?? 0, said: el.textContent.trim().length > 0 }; }));

/** The dialog offers exactly the looks and bars the checks go through, so one added to the product and not to the checks fails here. */
async function theseAreAllTheStyles({ page, url, viewport }) {
  await page.goto(`${url('bar-one-window')}&look=ledge`);
  await page.locator('.sb').waitFor();
  await settled(page);
  assert.deepEqual(await drawn(page), { look: 'ledge', bar: 'baseline', kept: '' }, 'a person who never chose a bar does not get Baseline, or something was kept for them');
  const picker = await openStyles(page, viewport);
  const [looks, bars] = [await choices(picker, 'Look'), await choices(picker, 'Start bar')];
  assert.deepEqual(looks.map((c) => c.id), LOOKS, 'the looks the dialog offers are not the looks the checks go through (start-bar-styles.mjs)');
  assert.deepEqual(bars.map((c) => c.id), BARS, 'the start bars the dialog offers are not the bars the checks go through (start-bar-styles.mjs)');
  assert.deepEqual([looks.filter((c) => c.on).map((c) => c.id), bars.filter((c) => c.on).map((c) => c.id)], [['ledge'], ['baseline']], 'what is in use is not what is marked');
  for (const c of [...looks, ...bars]) assert.ok(c.h >= 44 && c.preview >= 100 && c.said && c.right <= viewport.width, `"${c.id}" has no picture or name of itself, is too small to press, or leaves the screen: ${JSON.stringify(c)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'the dialog makes the page scroll sideways');
  const axe = await new AxeBuilder({ page }).include('[data-testid="desk-style-picker"]').analyze();
  assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 160)}`), []);
}

/** Each is chosen apart: a bar leaves the look as it was and a look leaves the bar, by keys alone, and what was chosen is kept. */
async function aLookAndABarAreChosenApart({ page, url, viewport }) {
  await page.goto(`${url('bar-one-window')}&look=ledge`);
  await page.locator('.sb').waitFor();
  const picker = await openStyles(page, viewport);
  // The arrows move within a group and choose as they go; Tab goes from one group to the other.
  await picker.getByRole('radiogroup', { name: 'Look', exact: true }).getByRole('radio', { checked: true }).focus();
  await page.keyboard.press('ArrowRight');
  await desk(page).and(page.locator('[data-look="altitude"]')).waitFor();
  assert.deepEqual(await drawn(page), { look: 'altitude', bar: 'baseline', kept: '' }, 'choosing a look changed or kept a bar');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[role="radiogroup"]')?.getAttribute('aria-labelledby') !== null && document.activeElement?.getAttribute('role')), 'radio', 'Tab from the looks does not reach the start bars');
  const order = BARS.length > 1 ? [...BARS.slice(1), BARS[0]] : [BARS[0]];
  for (const next of order) {
    await page.keyboard.press(BARS.length > 1 ? 'ArrowRight' : 'Enter');
    await page.locator(`.sb[data-bar="${next}"]`).waitFor();
    await page.waitForFunction((id) => document.documentElement.dataset.deskKeptBar === id, next);
    assert.equal((await drawn(page)).look, 'altitude', `choosing ${next} changed the look`);
    assert.ok(await page.locator('.desk-window, [data-testid="desk-phone-bar"]').count() > 0, `choosing ${next} closed the window`);
  }
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
}

/** A bar kept by a newer build is drawn as the first one, and what was kept is left alone until the person chooses. */
async function aBarThisBuildDoesNotKnowIsBaselineAndIsKept({ page, url }) {
  await page.goto(`${url('bar-day-quiet')}&bar=comet`);
  await page.locator('.sb').waitFor();
  await settled(page);
  assert.deepEqual(await drawn(page), { look: 'classic', bar: 'baseline', kept: 'comet' });
}
for (const check of [theseAreAllTheStyles, aLookAndABarAreChosenApart, aBarThisBuildDoesNotKnowIsBaselineAndIsKept]) check.colourBlind = true;
// The dialog's own contrast is a matter of theme.
theseAreAllTheStyles.colourBlind = false;

/** A phone's row, under a finger: the windows' chip lists them and goes to the one chosen; a suspended app's box opens its card, whole on the screen. */
async function aPhonesRowOpensWhatItShows({ page, url, viewport }) {
  if (!phoneOf(viewport)) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await phone.goto(url('bar-day-quiet'));
    await phone.locator('.sb').waitFor();
    await settled(phone);
    const chip = phone.getByTestId('desk-windows');
    const was = await chip.getAttribute('aria-label');
    assert.match(was, /^5 open windows\. .+ is in front$/);
    await chip.tap();
    const sheet = phone.getByTestId('desk-menu-sheet');
    await sheet.waitFor();
    await settled(phone);
    const rows = await sheet.locator('.desk-sheet-row').evaluateAll((els) => els.map((el) => ({ name: el.getAttribute('aria-label'), h: el.getBoundingClientRect().height })));
    assert.equal(rows.length, 5, `the sheet lists ${rows.length} of 5 windows`);
    assert.ok(rows.every((r) => r.h >= 44), 'a window\'s row in the sheet is under 44px');
    await sheet.getByRole('button', { name: rows.find((r) => !/in front/i.test(r.name)).name, exact: true }).tap();
    await sheet.waitFor({ state: 'detached' });
    await phone.waitForFunction((before) => document.querySelector('[data-testid="desk-windows"]').getAttribute('aria-label') !== before, was);
    await phone.goto(url('bar-one-window'));
    await phone.getByTestId('desk-suspended').first().tap();
    const card = phone.getByTestId('desk-suspended-card');
    await card.waitFor();
    await settled(phone);
    assert.ok(await card.evaluate((el) => { const r = el.getBoundingClientRect(); return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), 'a suspended app\'s card leaves the phone\'s screen');
  } finally {
    await context.close();
  }
}
aPhonesRowOpensWhatItShows.colourBlind = true;

export const START_BAR_CHOICE_CHECKS = { theseAreAllTheStyles, aLookAndABarAreChosenApart, aBarThisBuildDoesNotKnowIsBaselineAndIsKept, ...forEveryStyle({ aPhonesRowOpensWhatItShows }) };
