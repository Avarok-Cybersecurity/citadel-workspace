/**
 * A notice about the whole workspace or the call never lies on what someone came to press.
 * "Nobody has claimed this workspace yet" was fixed over the page and covered the message box on a phone.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

const meet = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function theUnclaimedNoticeHasItsOwnRow({ page, url, viewport }) {
  for (const width of viewport.width < 768 ? [390, 360] : [viewport.width]) {
    await page.setViewportSize({ width, height: viewport.height });
    await page.goto(url('space-unclaimed') + '&tab=chat');
    const notice = page.getByTestId('claim-later-banner');
    await notice.waitFor({ state: 'visible' });
    await page.locator('[data-composer]').first().waitFor({ state: 'visible' });
    await settled(page);
    const box = await notice.boundingBox();
    const rest = { 'the message box': page.locator('[data-composer-row]').first(), 'the tab bar': page.getByRole('tablist').first(), 'the top bar': page.getByRole('banner').first() };
    for (const [what, part] of Object.entries(rest)) {
      const other = await part.boundingBox();
      assert.ok(other !== null, `${what} is not drawn`);
      assert.ok(!meet(box, other), `at ${width}px the notice covers ${what}: ${JSON.stringify(box)} and ${JSON.stringify(other)}`);
      assert.ok(other.y >= 0 && other.y + other.height <= viewport.height + 0.5, `at ${width}px the notice pushed ${what} off the screen: ${JSON.stringify(other)}`);
    }
    assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `at ${width}px the notice runs off the screen`);
    if (width < 768) assert.ok(box.height <= 56, `at ${width}px the notice is ${Math.round(box.height)}px tall: more than one row`);
  }
}

async function theTapToHearNoticeLeavesTheCallButtons({ page, url, viewport }) {
  await page.goto(url('call-sound-refused'));
  const notice = page.getByText('Tap anywhere to hear the call');
  await notice.waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await notice.count(), 1, 'it is said twice');
  const box = await notice.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, 'the notice runs off the screen');
  const buttons = await page.locator('[data-testid="call-stage"] button, header button, [data-testid="office-header-actions"] button').evaluateAll((all) => all.filter((b) => b.checkVisibility()).map((b) => { const { x, y, width, height } = b.getBoundingClientRect(); return { name: b.getAttribute('aria-label') ?? b.textContent, x, y, width, height }; }));
  assert.ok(buttons.length >= 4, `only ${buttons.length} buttons are drawn`);
  assert.deepEqual(buttons.filter((b) => meet(box, b)).map((b) => b.name), [], 'the notice covers these buttons');
}

export const PAGE_NOTICE_CHECKS = { theUnclaimedNoticeHasItsOwnRow, theTapToHearNoticeLeavesTheCallButtons };
