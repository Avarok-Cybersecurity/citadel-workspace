/**
 * The removed-contacts dialog (components/contacts/RemovedContactsDialog.tsx), at rest: inside the
 * viewport with its list scrolling rather than its footer leaving the screen; every sentence wraps
 * whole inside its row beside, never under, its button; "Send request again" and OK are 44px
 * targets a centre click reaches; Tab and Shift+Tab stay inside; OK hands focus back to what
 * opened it; no serious or critical axe finding, and text that reads as painted.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { assertReadsAsPainted } from './checks-home.mjs';

const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const MIN_TARGET = 44;

async function open(page, url, scenario) {
  await page.goto(url(scenario));
  const opener = page.getByTestId('removed-contacts-opener');
  await opener.focus();
  await opener.press('Enter');
  const dialog = page.getByTestId('removed-contacts');
  await dialog.waitFor({ state: 'visible' });
  await settled(page);
  return dialog;
}

async function aTarget(page, button, where) {
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  assert.ok(box.width >= MIN_TARGET && box.height >= MIN_TARGET, `${where} is ${Math.round(box.width)}x${Math.round(box.height)} (needs ${MIN_TARGET})`);
  const hit = await button.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  assert.ok(hit, `a click at the centre of ${where} does not reach it`);
  return box;
}

/** Fits the screen, and every row's sentence is whole and clear of its button. */
async function itFitsWithLongNamesAndManyRows({ page, url, viewport }) {
  for (const scenario of ['removed-contacts-one', 'removed-contacts-many']) {
    const dialog = await open(page, url, scenario);
    const box = await dialog.boundingBox();
    assert.ok(inside(box, { x: 0, y: 0, ...viewport }), `${scenario}: the dialog ${JSON.stringify(box)} leaves the ${viewport.width}x${viewport.height} viewport`);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= viewport.width, `${scenario}: the page is ${width}px wide in a ${viewport.width}px viewport`);
    const ok = page.getByRole('button', { name: 'OK' });
    assert.ok(inside(await ok.boundingBox(), box), `${scenario}: OK is outside the dialog`);
    const list = page.getByTestId('removed-contacts-list');
    const listBox = await list.boundingBox();
    const rows = page.getByTestId('removed-contact');
    for (let i = 0; i < await rows.count(); i += 1) {
      const row = rows.nth(i);
      await row.scrollIntoViewIfNeeded();
      const rowBox = await row.boundingBox();
      const sentence = row.locator('span');
      const clipped = await sentence.evaluate((el) => el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5);
      assert.ok(!clipped, `${scenario}: row ${i}'s sentence is cut off`);
      const text = await sentence.boundingBox();
      assert.ok(inside(text, rowBox) && inside(rowBox, listBox), `${scenario}: row ${i} ${JSON.stringify(rowBox)} leaves the list ${JSON.stringify(listBox)}`);
      const button = await aTarget(page, row.getByRole('button'), `${scenario}: row ${i}'s "Send request again"`);
      assert.ok(!overlaps(text, button), `${scenario}: row ${i}'s sentence runs under its button`);
    }
    await aTarget(page, ok, `${scenario}: OK`);
  }
}

/**
 * Tab and Shift+Tab never leave the dialog, one press past every control each way; OK closes it and
 * focus is back on what opened it. WebKit, like Safari, Tabs between fields only: Alt+Tab is its
 * every-control key (checks-saved-file.mjs).
 */
async function focusStaysInsideAndComesBack({ page, url }) {
  const dialog = await open(page, url, 'removed-contacts-many');
  const stops = await dialog.locator('button').count();
  const tab = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (const key of [tab, `Shift+${tab}`]) {
    for (let i = 0; i <= stops; i += 1) {
      await page.keyboard.press(key);
      const within = await dialog.evaluate((el) => el.contains(document.activeElement));
      assert.ok(within, `after ${i + 1} × ${key} focus left the dialog`);
    }
  }
  await page.getByRole('button', { name: 'OK' }).click();
  await dialog.waitFor({ state: 'detached' });
  const back = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
  assert.equal(back, 'removed-contacts-opener', 'focus did not return to what opened the dialog');
}

async function axeFindsNothingBlocking({ page, url }) {
  for (const scenario of ['removed-contacts-one', 'removed-contacts-many']) {
    await open(page, url, scenario);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert.equal(blocking.length, 0, `${scenario}: ${blocking.map((v) => `${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join(' | ')}`);
    // axe cannot see contrast through the overlay behind the dialog: read the pixels (painted-contrast.mjs).
    // A row the list cuts off is measured against what lies past the cut (OK, at 1280px), so with many
    // rows each is measured alone, scrolled whole into view.
    if (scenario === 'removed-contacts-one') {
      await assertReadsAsPainted(page, '[data-testid="removed-contacts"]', `${scenario}'s dialog`);
      continue;
    }
    const rows = page.getByTestId('removed-contact');
    for (let i = 0; i < await rows.count(); i += 1) {
      await rows.nth(i).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await assertReadsAsPainted(page, `[data-testid="removed-contacts-list"] > li:nth-child(${i + 1})`, `${scenario}'s row ${i}`);
    }
  }
}

export const REMOVED_CONTACTS_CHECKS = { itFitsWithLongNamesAndManyRows, focusStaysInsideAndComesBack, axeFindsNothingBlocking };
