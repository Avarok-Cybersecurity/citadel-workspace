import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';

/**
 * What changes place in a start bar, in every bar and look: a suspended app goes from where its
 * window stood to where it stands by the clock, and a resumed one comes back from there. Measured
 * with motion allowed (the gate's own legs ask for less), on the movement itself: where it starts,
 * what it animates, where it ends.
 */
const phoneOf = (viewport) => viewport.width < 768;
const SUSPENDED = 2;

/** The box that came, once the page has drawn it: where it stands, where its movement starts, and what moves. */
const came = (page, kind) => page.waitForFunction((k) => {
  const box = document.querySelector(`.sb [data-slide="${k}"][data-came]`);
  if (box === null) return null;
  // Its coming, not a colour that eases on the same box.
  const moving = box.getAnimations().find((a) => a.animationName !== undefined);
  const frames = moving?.effect?.getKeyframes() ?? [];
  const shift = new DOMMatrix(getComputedStyle(box).transform).m41;
  return {
    came: box.dataset.came, stands: box.getBoundingClientRect().left - shift, name: moving?.animationName ?? '',
    starts: frames.length === 0 || !frames[0].transform || frames[0].transform === 'none' ? 0 : new DOMMatrix(frames[0].transform).m41,
    moves: [...new Set(frames.flatMap((f) => Object.keys(f)))].filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)).sort(),
  };
}, kind).then((handle) => handle.jsonValue());
const leftOf = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().left);
const suspend = (page) => page.evaluate((id) => { window.dispatchEvent(new CustomEvent('stage:suspend', { detail: id })); }, SUSPENDED);
const ended = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.target?.closest?.('.sb') == null || a.playState !== 'running'));

async function whatChangesPlaceMovesFromWhereItStood({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  const windowBox = phone ? '[data-testid="desk-windows"]' : `.sb [data-slide="window"][data-ids*='"${SUSPENDED}"']`;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(url('bar-day-quiet'));
  await page.locator('.sb').waitFor();
  await settled(page);
  assert.equal(await page.locator('.sb [data-came]').count(), 0, 'something in the bar came from somewhere before anything changed');
  const stood = await leftOf(page, windowBox);
  await suspend(page);
  const there = await came(page, 'suspended');
  assert.equal(there.came, 'slide', 'a suspended app appears by the clock instead of going there');
  assert.ok(Math.abs(stood - there.stands) > 60, `the window stood ${Math.abs(stood - there.stands)}px from the box, so no movement was measured`);
  assert.ok(Math.abs(there.starts - (stood - there.stands)) <= 1, `the box starts ${there.starts}px away; its window stood ${stood - there.stands}px away`);
  assert.deepEqual(there.moves, ['opacity', 'transform'], 'the movement lays the bar out again');
  await ended(page);
  const endsAt = await leftOf(page, '.sb [data-slide="suspended"][data-came]');
  assert.ok(Math.abs(endsAt - there.stands) <= 0.5, `the box does not end where it stands: it ends at ${endsAt}px and stood at ${there.stands}px when it set out`);
  if (!phone) {
    // Resumed, it comes back among the windows from where its box stood, whatever its window is called now.
    await page.locator('.sb [data-slide="suspended"][data-came]').click();
    const back = await came(page, 'window');
    assert.equal(back.came, 'slide', 'a resumed app appears among the windows instead of coming back');
    assert.ok(Math.abs(back.starts - (there.stands - back.stands)) <= 1, `the window starts ${back.starts}px away; its box stood ${there.stands - back.stands}px away`);
    assert.deepEqual(back.moves, ['opacity', 'transform']);
    await ended(page);
  }
  // Asked for less motion, it appears where it stands and nothing travels.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(url('bar-day-quiet'));
  await page.locator('.sb').waitFor();
  await settled(page);
  await suspend(page);
  const still = await came(page, 'suspended');
  assert.deepEqual([still.starts, still.moves.includes('transform')], [0, false], 'with less motion asked for, the box still travels');
}
whatChangesPlaceMovesFromWhereItStood.colourBlind = true;

export const START_BAR_MOVE_CHECKS = forEveryStyle({ whatChangesPlaceMovesFromWhereItStood });
