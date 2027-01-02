import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { fits } from './checks-volunteer.mjs';

/**
 * "Keep connection records" on the lender's card and on the admins': every word and control inside the
 * card, a finger's room on a phone, and each switch turned on by keyboard, the lender's through its question.
 */
const shot = async (page, name, viewport) => {
  if (!process.env.VPN_SHOTS) return;
  const records = page.getByTestId('vpn-offer-records');
  if (name !== 'lender-question' && await records.count() > 0) await records.evaluate((n) => n.scrollIntoView({ block: 'end' }));
  const theme = new URL(page.url()).searchParams.get('theme');
  await page.screenshot({ path: `${process.env.VPN_SHOTS}/${name}-${viewport.width}-${theme}.png`, fullPage: true });
};

async function opens(page, url, viewport, scene, testid) {
  await page.goto(url(scene));
  const card = page.getByTestId(testid);
  await card.getByRole('switch', { name: 'Keep connection records' }).waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  await fits(page, viewport);
  const over = await card.evaluate((c) => [...c.querySelectorAll('button, input, p, span, label')].filter((n) => n.checkVisibility() && !n.closest('.sr-only') && n.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5).map((n) => n.textContent));
  assert.deepEqual(over, [], `past the card's right edge at ${viewport.width}px in ${scene}`);
  return card;
}

/** On a phone, what a finger hits 21 px above and below each control's middle is that control, or its label. */
async function takeAFinger({ page, url, viewport }, scene, testid, ids) {
  if (viewport.width >= 768) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await opens(phone, url, viewport, scene, testid);
    const missed = await phone.evaluate((all) => all.filter((id) => {
      const node = document.getElementById(id);
      node.scrollIntoView({ block: 'center' });
      const box = node.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      return [y - 21, y + 21].some((at) => {
        const hit = document.elementFromPoint(x, at);
        return !(node.contains(hit) || hit?.closest('label')?.htmlFor === id);
      });
    }), ids);
    assert.deepEqual(missed, [], 'smaller than a finger');
  } finally {
    await context.close();
  }
}

const aLenderIsAskedBeforeRecordsAreKept = async ({ page, url, viewport }) => {
  await opens(page, url, viewport, 'vpn-offer-recording', 'vpn-offer');
  await shot(page, 'lender-on', viewport);
  const card = await opens(page, url, viewport, 'vpn-offer-on', 'vpn-offer');
  await shot(page, 'lender-off', viewport);
  const keeps = card.getByRole('switch', { name: 'Keep connection records' });
  await takeAFinger({ page, url, viewport }, 'vpn-offer-on', 'vpn-offer', ['vpn-offer-records-switch', 'vpn-offer-records-days', 'vpn-offer-records-mostMb']);
  await keeps.focus();
  await page.keyboard.press('Space');
  const dialog = page.getByRole('alertdialog', { name: 'Keep records about the people who use your connection?' });
  await page.locator('[role="alertdialog"][style*="pointer-events: auto"]').waitFor();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height, 'the question leaves the screen');
  for (const button of await dialog.getByRole('button').all()) {
    const at = await button.boundingBox();
    assert.ok(at.x >= box.x && at.x + at.width <= box.x + box.width + 0.5, 'an answer leaves the question');
    if (viewport.width < 768) assert.ok(at.height >= 44, 'an answer is too low for a finger');
  }
  await shot(page, 'lender-question', viewport);
  await dialog.getByRole('button', { name: 'Keep records' }).focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await card.locator('#vpn-offer-records-switch[aria-checked="true"]:not([disabled])').waitFor();
  await keeps.focus();
  await page.keyboard.press('Space');
  await card.getByText('No new records are kept. Older ones are deleted after 30 days.').waitFor();
  await fits(page, viewport);
  await shot(page, 'lender-turned-off', viewport);
};

const anAdminSetsWhetherServersKeepRecords = async ({ page, url, viewport }) => {
  const card = await opens(page, url, viewport, 'vpn-servers', 'vpn-advertise-card');
  await shot(page, 'admin-off', viewport);
  const keeps = card.getByRole('switch', { name: 'Keep connection records' });
  await takeAFinger({ page, url, viewport }, 'vpn-servers', 'vpn-advertise-card', ['vpn-keep-records']);
  await keeps.focus();
  await page.keyboard.press('Space');
  await card.locator('#vpn-keep-records[aria-checked="true"]:not([disabled])').waitFor();
  await shot(page, 'admin-on', viewport);
};

export const VPN_RECORDS_CHECKS = { aLenderIsAskedBeforeRecordsAreKept, anAdminSetsWhetherServersKeepRecords };
