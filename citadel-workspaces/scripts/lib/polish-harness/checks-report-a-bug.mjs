import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

/**
 * "Report a Bug" in a real engine, from the account menu to the thank-you: the form fits, takes the
 * focus and gives it back, its targets are 44px, it stays above a phone's keyboard, and a send that
 * fails keeps every word. Run by check-ui-sweep-geometry (desktop and 390px) and by check-mobile-fit
 * (390 and 360px, touch, with a driven keyboard).
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const TAP = 44;
const TEXT = 'The calendar went blank after I changed the week.';
const ID = 'br_0123456789abcdef01234567';
const dialog = (page) => page.getByTestId('report-a-bug-dialog');
const field = (page) => page.getByRole('textbox', { name: 'Please explain what happened?' });
const submit = (page) => page.getByTestId('report-a-bug-submit');

async function openMenu(page, url, scenario) {
  await page.goto(url(scenario));
  await page.getByTestId('user-avatar-button').click();
  await page.getByRole('menu').waitFor({ state: 'visible' });
  await settled(page);
}

async function clean(page, state) {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="report-a-bug-dialog"]').withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `${state}: axe findings`);
}

async function inside(page, locator, what, { top, bottom, width }) {
  const box = await locator.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `${what} ${JSON.stringify(box)} leaves the ${width}px screen`);
  assert.ok(box.y >= top - 0.5 && box.y + box.height <= bottom + 0.5, `${what} ${JSON.stringify(box)} is outside ${top}..${bottom}`);
  return box;
}

async function aBugIsReportedFromTheAccountMenu({ page, url, viewport }) {
  const answers = [503, 201];
  const bodies = [];
  await page.route('**/api/bug-reports', async (route) => {
    bodies.push(route.request().postDataJSON());
    const status = answers.shift();
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 201 ? { id: ID } : { error: 'paused' }) });
  });
  try {
    await openMenu(page, url, 'report-a-bug');
    const item = page.getByRole('menuitem', { name: 'Report a bug' });
    if (viewport.width < 768) {
      const row = await item.boundingBox();
      assert.ok(row.height >= TAP - 0.5, `"Report a bug" is ${row.height}px tall in the phone's menu`);
    }
    await item.click();
    await dialog(page).waitFor({ state: 'visible' });
    await settled(page);
    const screen = { top: 0, bottom: viewport.height, width: viewport.width };
    await inside(page, dialog(page), 'the form', screen);
    await page.waitForFunction(() => document.activeElement?.id === 'report-a-bug-text', undefined, { timeout: 2000 });
    assert.ok(await submit(page).isDisabled(), 'Submit works with nothing written');
    await page.keyboard.type(TEXT);
    const box = await inside(page, submit(page), 'Submit', screen);
    assert.ok(box.height >= TAP, `Submit is ${box.height}px tall`);
    await clean(page, 'written');

    // Keyboard alone: Tab from the field reaches Submit.
    // WebKit, like Safari, moves Tab between fields only; Alt+Tab is its every-control traversal.
    const webkit = page.context().browser()?.browserType().name() === 'webkit';
    await page.keyboard.press(webkit ? 'Alt+Tab' : 'Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'report-a-bug-submit');
    await page.keyboard.press('Enter');
    await page.getByTestId('report-a-bug-not-sent').waitFor({ state: 'visible' });
    assert.equal(await field(page).inputValue(), TEXT, 'a failed send lost the text');
    await inside(page, submit(page), 'Submit after a failure', screen);
    await clean(page, 'not sent');

    await submit(page).click();
    await page.getByTestId('bug-report-sent').waitFor({ state: 'visible' });
    assert.deepEqual(bodies.map((b) => b.note), [TEXT, TEXT]);
    await clean(page, 'sent');
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    const back = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    assert.equal(back, 'user-avatar-button', `closing left the focus on ${back}`);
  } finally {
    await page.unroute('**/api/bug-reports');
  }
}

async function aSelfHostedPageOffersNoReport({ page, url }) {
  await openMenu(page, url, 'report-a-bug-self-hosted');
  assert.ok(await page.getByTestId('account-menu-settings').isVisible(), 'the menu did not open');
  assert.equal(await page.getByTestId('account-menu-report-a-bug').count(), 0, 'a report with nowhere to go is offered');
}

/** As on iOS: the visual viewport shrinks and pans; the layout viewport keeps its size (installDrivenViewport). */
async function theFormStaysAboveTheKeyboard({ page, url, viewport }) {
  await openMenu(page, url, 'report-a-bug');
  await page.getByTestId('account-menu-report-a-bug').click();
  await dialog(page).waitFor({ state: 'visible' });
  await field(page).fill(Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'));
  const seen = { top: 40, bottom: 440, width: viewport.width };
  await page.evaluate(({ top, bottom }) => window.__keyboard(bottom - top, top), seen);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settled(page);
  await inside(page, dialog(page), 'the form with the keyboard open', seen);
  await submit(page).scrollIntoViewIfNeeded();
  await inside(page, submit(page), 'Submit with the keyboard open', seen);
  await page.evaluate(() => window.__keyboard(null, 0));
}

export const REPORT_A_BUG_CHECKS = { aBugIsReportedFromTheAccountMenu, aSelfHostedPageOffersNoReport };
export const REPORT_A_BUG_PHONE_CHECKS = { ...REPORT_A_BUG_CHECKS, theFormStaysAboveTheKeyboard };
