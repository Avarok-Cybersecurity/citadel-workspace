/**
 * A notice about the whole workspace or the call never lies on what someone came to press.
 * "Nobody has claimed this workspace yet" was fixed over the page and covered the message box on a phone.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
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

/** Longer than one row on a phone, open or not: it still takes its own room, and the message box stays on screen. */
async function theKeepPhraseLineCoversNothing({ page, url, viewport }) {
  await page.goto(url('space-keep-phrase') + '&tab=chat');
  const notice = page.getByTestId('keep-phrase-notice');
  await notice.waitFor({ state: 'visible' });
  await page.locator('[data-composer]').first().waitFor({ state: 'visible' });
  for (const open of [false, true]) {
    if (open) await page.getByTestId('keep-phrase-more').click();
    await settled(page);
    assert.equal(await page.getByTestId('keep-phrase-detail').isVisible(), open);
    const box = await notice.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, 'the notice runs off the screen');
    for (const [what, part] of Object.entries({ 'the message box': page.locator('[data-composer-row]').first(), 'the tab bar': page.getByRole('tablist').first(), 'the top bar': page.getByRole('banner').first() })) {
      const other = await part.boundingBox();
      assert.ok(other !== null && !meet(box, other), `the notice covers ${what}: ${JSON.stringify(box)} and ${JSON.stringify(other)}`);
      assert.ok(other.y >= 0 && other.y + other.height <= viewport.height + 0.5, `the notice pushed ${what} off the screen: ${JSON.stringify(other)}`);
    }
    for (const id of ['keep-phrase-more', 'keep-phrase-close']) {
      const target = await page.getByTestId(id).boundingBox();
      assert.ok(target.width >= 24 && target.height >= 24, `${id} is a ${target.width}x${target.height} target, under 24px`);
    }
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="keep-phrase-notice"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    assert.deepEqual(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), [], 'the notice');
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

/**
 * "Video paused: weak connection" stands in the paused tile, whole, and covers nothing: not the
 * person's avatar, not the name plate or the connection badge drawn over every tile, not another
 * tile and not a call button. At a phone's width a tile is short, which is where it would.
 */
async function theVideoPausedNoticeCoversNothing({ page, url, viewport }) {
  await page.goto(url('call-video-paused'));
  const notice = page.getByTestId('participant-video-paused');
  await notice.waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await notice.count(), 1, 'one tile is paused, so the notice is said once');
  assert.equal((await notice.textContent())?.trim(), 'Video paused: weak connection');
  const box = await notice.boundingBox();
  const tile = page.getByTestId('participant-tile-3');
  const tileBox = await tile.boundingBox();
  const inside = box.x >= tileBox.x - 0.5 && box.y >= tileBox.y - 0.5 && box.x + box.width <= tileBox.x + tileBox.width + 0.5 && box.y + box.height <= tileBox.y + tileBox.height + 0.5;
  assert.ok(inside, `at ${viewport.width}px the notice leaves its tile: ${JSON.stringify(box)} in ${JSON.stringify(tileBox)}`);
  const whole = await notice.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
  assert.ok(whole, `at ${viewport.width}px the notice is cut short`);
  const parts = await tile.evaluate((t, own) => [...t.querySelectorAll('*')].filter((el) => el.checkVisibility() && el.childElementCount === 0 && !own.includes(el.getAttribute('data-testid')) && !el.closest('[data-testid="participant-video-paused"]') && !el.classList.contains('sr-only'))
    .map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return { name: el.getAttribute('data-testid') ?? el.tagName.toLowerCase() + (el.textContent ? ` "${el.textContent.trim()}"` : ''), x, y, width, height }; })
    .filter((b) => b.width > 0 && b.height > 0), ['participant-video-paused']);
  assert.ok(parts.length >= 3, `only ${parts.length} parts of the tile are drawn`);
  const others = await page.locator('[data-testid="call-stage"] button, [data-testid^="participant-tile-"]:not([data-testid="participant-tile-3"])').evaluateAll((all) => all.filter((b) => b.checkVisibility())
    .map((b) => { const { x, y, width, height } = b.getBoundingClientRect(); return { name: b.getAttribute('aria-label') ?? b.getAttribute('data-testid'), x, y, width, height }; }));
  assert.ok(others.length >= 4, `only ${others.length} other tiles and buttons are drawn`);
  assert.deepEqual([...parts, ...others].filter((b) => meet(box, b)).map((b) => b.name), [], `at ${viewport.width}px the notice covers these`);
}

export const PAGE_NOTICE_CHECKS = { theUnclaimedNoticeHasItsOwnRow, theKeepPhraseLineCoversNothing, theTapToHearNoticeLeavesTheCallButtons, theVideoPausedNoticeCoversNothing };
