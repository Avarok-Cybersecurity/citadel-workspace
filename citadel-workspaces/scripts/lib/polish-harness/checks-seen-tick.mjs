/**
 * Your own message's time, tick and "Seen", side by side and touching nothing, with a mouse and on a
 * touchscreen. The tick's touch target is 44px and reaches back over the time by a margin sized for
 * the tick alone; with "Seen" beside it that margin drew the tick and the word over the time
 * ("12:56✓✓MSeen" on staging at 390px, live audit 2026-12-25).
 *
 * Its own touch context, as checks-chat-ux-touch.mjs: the matrix's pages have a mouse.
 */
import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { settled } from './checks-chat-links.mjs';

const r = Math.round;

async function lines(page, url) {
  await page.goto(url('chat-links'));
  await page.locator('[data-message-id="plain-own"] [data-testid="message-seen"]').waitFor({ state: 'visible', timeout: 10_000 });
  await settled(page);
  return page.evaluate(() => [...document.querySelectorAll('[data-message-id$="-own"] [data-testid="message-line"]')].map((line) => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right }; };
    return { time: box(line.querySelector('[data-testid="message-timestamp"]')), tick: box(line.querySelector('[data-testid="message-status-read"]')), seen: box(line.querySelector('[data-testid="message-seen"]')) };
  }));
}

function standApart(found, where) {
  assert.ok(found.length > 0, `${where}: no own message line was measured`);
  for (const { time, tick, seen } of found) {
    assert.ok(tick.left >= time.right + 2, `${where}: the tick [${r(tick.left)}, ${r(tick.right)}] is drawn over the time [${r(time.left)}, ${r(time.right)}]`);
    assert.ok(seen.left >= tick.right, `${where}: "Seen" [${r(seen.left)}] is drawn over the tick [${r(tick.right)}]`);
  }
}

async function theSeenTickStandsClearOfTheTime({ page, url, viewport }) {
  standApart(await lines(page, url), 'with a mouse');
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: page.context().browser().browserType().name() === 'chromium', reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    assert.ok(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the context is not emulating touch, so this check proves nothing');
    standApart(await lines(touch, url), 'on a touchscreen');
  } finally {
    await context.close();
  }
}
theSeenTickStandsClearOfTheTime.colourBlind = true;

export const SEEN_TICK_CHECKS = { theSeenTickStandsClearOfTheTime };
