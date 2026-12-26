import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';

/** Every finite animation over: a spinner turns for ever (index.css keeps it turning under reduced motion), and waiting on it would never end. */
export const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) =>
  a.effect?.getComputedTiming().iterations === Infinity || a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });

/**
 * Resolves once the page is drawn in the typeface it keeps. For a check that does not wait for `load` and
 * compares two moments: the harness draws before its faces are in, where the app draws only once its typeface
 * is decided (lib/theme/material/browser-fonts.ts), and a fallback wider than Inter wraps a title until then.
 */
export async function inItsTypeface(page) {
  await page.waitForFunction(() => document.documentElement.dataset.typeface !== undefined, undefined, { timeout: 10_000 });
  // Laid out in it, so a face only this text needs has been asked for; then that one is in too.
  await page.evaluate(async () => { document.body.getBoundingClientRect(); await document.fonts.ready; });
}

/** WCAG 2.2 target size minimum, in CSS px. */
const MIN_TARGET = 24;

/**
 * An OFF switch has a boundary a person can see: its outline against what it sits on is at least 3:1
 * (WCAG 1.4.11). The track alone is the input colour, about 1.1:1 on the page, so an off switch read as
 * nothing there. axe does not measure this.
 */
async function anOffSwitchIsVisible({ page, url }) {
  await page.goto(url('settings-privacy'));
  const shown = await page.locator('[data-testid="settings-section"]').first().waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
  assert.ok(shown, `no settings section at ${page.url()}: ${(await page.evaluate(() => document.body.innerText)).slice(0, 120)}`);
  await settled(page);
  const states = await page.locator('[role="switch"]').evaluateAll((all) => all.map((el) => `${el.id}:${el.getAttribute('data-state')}`));
  const off = page.locator('[role="switch"][data-state="unchecked"]').first();
  assert.ok(await off.count() > 0, `the privacy section has no switch that is off: ${states.join(', ')}`);
  const { outline, surface } = await off.evaluate((el) => {
    const channels = (css) => css.match(/[\d.]+/g).slice(0, 4).map(Number);
    let node = el.parentElement;
    let behind = [255, 255, 255, 1];
    while (node) {
      const c = channels(getComputedStyle(node).backgroundColor);
      if ((c[3] ?? 1) === 1) { behind = c; break; }
      node = node.parentElement;
    }
    // A transparent border draws nothing: then the boundary is the track's own fill.
    const border = channels(getComputedStyle(el).borderTopColor);
    return { outline: (border[3] ?? 1) === 0 ? channels(getComputedStyle(el).backgroundColor) : border, surface: behind };
  });
  const luminance = ([r, g, b]) => [r, g, b].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [luminance(outline), luminance(surface)].sort((a, b) => b - a);
  const ratio = (hi + 0.05) / (lo + 0.05);
  assert.ok(ratio >= 3, `an off switch's outline is ${ratio.toFixed(2)}:1 against what it sits on (needs 3:1)`);
}

/**
 * A switch's knob is seen on its track in both states, at 3:1 or better (WCAG 1.4.11): on, and off. The knob
 * was the page's colour, so on a dark page an off switch had no knob to see and an on one a dark knob on purple.
 */
async function aSwitchKnobIsSeenOnAndOff({ page, url }) {
  await page.goto(url('settings-privacy'));
  await page.locator('[role="switch"]').first().waitFor({ state: 'visible' });
  await settled(page);
  const read = (el) => {
    const channels = (css) => css.match(/[\d.]+/g).slice(0, 4).map(Number);
    const luminance = ([r, g, b]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const knob = channels(getComputedStyle(el.firstElementChild).backgroundColor);
    const track = channels(getComputedStyle(el).backgroundColor);
    if ((knob[3] ?? 1) < 1 || (track[3] ?? 1) < 1) return { ratio: 0, why: 'a see-through knob or track cannot be measured as a colour' };
    const [hi, lo] = [luminance(knob), luminance(track)].sort((a, b) => b - a);
    return { ratio: (hi + 0.05) / (lo + 0.05), why: `knob rgb(${knob.slice(0, 3)}) on track rgb(${track.slice(0, 3)})` };
  };
  for (const state of ['checked', 'unchecked']) {
    const one = page.locator(`[role="switch"][data-state="${state}"]:not([disabled])`).first();
    assert.ok(await one.count() > 0, `the privacy section has no switch that is ${state}`);
    const { ratio, why } = await one.evaluate(read);
    assert.ok(ratio >= 3, `a switch that is ${state} shows its knob at ${ratio.toFixed(2)}:1 (${why}); it needs 3:1`);
  }
}

/** In the page: every enabled, focusable control under `min` px either way, less those matching `skip`. */
function listSmall({ min, skip }) {
  return [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], input:not([type="hidden"]), select')]
    .filter((el) => el.tabIndex >= 0 && !el.disabled && !el.closest('[aria-hidden="true"]') && (skip === null || !el.matches(skip)))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < min || r.height < min))
    .map(({ el, r }) => `${el.tagName.toLowerCase()}[${el.dataset.testid ?? el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 20)}] ${Math.round(r.width)}x${Math.round(r.height)}`);
}

/** Every control on the screen is a target of at least 24px, in both directions. */
export const targetsAreBigEnough = (scenario, ready) => async ({ page, url }) => {
  await page.goto(url(scenario));
  await page.locator(ready).first().waitFor({ state: 'visible' });
  await settled(page);
  const small = await page.evaluate(listSmall, { min: MIN_TARGET, skip: null });
  assert.equal(small.length, 0, `${scenario}: ${small.slice(0, 6).join(' | ')}`);
};

/** A touch screen's target, in CSS px: what `--touch-target` (index.css) gives a coarse pointer. */
const TOUCH_TARGET = 44;
/** A switch's track and a checkbox's box are the control's look: they keep the 24px floor (`.tap-floor`). */
const DRAWN_AT_THEIR_SIZE = '[role="switch"], [role="checkbox"]';

/**
 * On a touch screen every control on the screen is 44px both ways: the shared primitives (Button at every
 * size and an icon Button both ways, a dialog's and a sheet's Close, a tab, every `.tap-target`) grow to it
 * under `pointer: coarse`, where they measured 24-43px. A mouse's layout is not changed by this. Switches and
 * checkboxes are not measured here (DRAWN_AT_THEIR_SIZE). Reduced motion: somebody typing pulses for as long as they type.
 */
export const touchTargetsAre44 = (scenario, ready) => async ({ page, url, viewport }) => {
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    await touch.goto(url(scenario));
    await touch.locator(ready).first().waitFor({ state: 'visible' });
    await settled(touch);
    assert.ok(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the touch context does not report a coarse pointer');
    const small = await touch.evaluate(listSmall, { min: TOUCH_TARGET, skip: DRAWN_AT_THEIR_SIZE });
    assert.equal(small.length, 0, `${scenario} on a touch screen: ${small.slice(0, 6).join(' | ')}`);
  } finally {
    await context.close();
  }
};

export const CONTROL_CHECKS = {
  anOffSwitchIsVisible,
  aSwitchKnobIsSeenOnAndOff,
  targetsInTheNodeChat: targetsAreBigEnough('node-chat', '[data-message-id]'),
  targetsInTheConversation: targetsAreBigEnough('p2p-conversation', '[data-message-id]'),
  targetsInSettings: targetsAreBigEnough('settings', '[data-testid="settings-section"]'),
  targetsInPrivacySettings: targetsAreBigEnough('settings-privacy', '[data-testid="settings-section"]'),
  targetsInNotificationSettings: targetsAreBigEnough('settings-notifications', '[data-testid="settings-notifications"]'),
  targetsAmongPeople: targetsAreBigEnough('people', '[data-avatar]'),
  targetsInTheOfficeHeader: targetsAreBigEnough('office-header', '[data-testid="hierarchy-breadcrumbs"]'),
  touchTargetsInTheConversation: touchTargetsAre44('p2p-conversation', '[data-message-id]'),
  // The space's chat holds a reply: its quote is a button that jumps to the original (it was 36px under a finger).
  touchTargetsInTheNodeChat: touchTargetsAre44('node-chat', '[data-testid="reply-quote"]'),
  touchTargetsInSettings: touchTargetsAre44('settings', '[data-testid="settings-section"]'),
  touchTargetsInFileProperties: touchTargetsAre44('file-properties', '[role="dialog"]'),
  touchTargetsInThePhotoViewer: touchTargetsAre44('photo-viewer', '[role="dialog"]'),
  touchTargetsInTheSignIn: touchTargetsAre44('sign-in-signed-out', '[data-testid="login-submit"]'),
  touchTargetsAmongAllMembers: touchTargetsAre44('all-members', '[data-avatar]'),
};
