import { strict as assert } from 'node:assert';

/** The running animations of the typing bubble's three dots, after one frame so a newly applied class has taken effect. */
async function bubbleDots(page) {
  return page.getByTestId('chat-typing-bubble').evaluate(async (bubble) => {
    await new Promise((done) => requestAnimationFrame(() => done()));
    return [...bubble.querySelectorAll('.typing-dot')].map((dot) => dot.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName ?? 'unnamed'));
  });
}

/**
 * The typing bubble at the foot of a channel's conversation: under Full motion its dots wave
 * (`typing-wave`, which lifts them); Lite swaps the keyframe for an opacity-only pulse
 * (`typing-pulse`) and keeps the bubble's row from sliding open; the OS reduced-motion preference
 * keeps every dot still. The harness runs under reduced motion, so this check asks for no
 * preference itself and puts the run's setting back when it is done.
 */
async function theTypingBubbleMovesOnlyAsTheMotionAllows({ page, url }) {
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(url('node-chat'));
    const bubble = page.locator('[data-testid="chat-typing-bubble"][data-typing="true"]');
    await bubble.waitFor({ state: 'attached' });
    assert.ok(await bubble.evaluate((el) => el.getAttribute('aria-hidden') === 'true'), 'the typing bubble is not hidden from assistive technology (the announcer speaks for it)');
    assert.deepEqual(await bubbleDots(page), [['typing-wave'], ['typing-wave'], ['typing-wave']], 'under Full motion the typing dots do not wave');
    await page.evaluate(() => document.documentElement.classList.add('lite-motion'));
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('lite-motion')), 'the Lite class did not stay on the page');
    assert.deepEqual(await bubbleDots(page), [['typing-pulse'], ['typing-pulse'], ['typing-pulse']], 'under Lite motion the dots do not swap to the opacity pulse');
    const slide = await bubble.evaluate((el) => getComputedStyle(el).transitionProperty);
    assert.equal(slide, 'opacity', `under Lite motion the bubble's row still slides open (${slide})`);
    await page.evaluate(() => document.documentElement.classList.remove('lite-motion'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.deepEqual(await bubbleDots(page), [[], [], []], 'with reduced motion asked for, the typing dots still move');
  } finally {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
}

/** The names of the animations running on the call header's live row and its glow layer (a pseudo-element). */
async function glowAnimations(page) {
  return page.locator('[data-testid="call-stage"] .call-live').evaluate(async (el) => {
    await new Promise((done) => requestAnimationFrame(() => done()));
    return el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && a.effect?.pseudoElement === '::before').map((a) => a.animationName);
  });
}

/**
 * The accent rule under a live call's header glows and breathes, slowly, under Full motion only
 * (styles/call-strip.css). Lite swaps the keyframe for a still one, as the tier does everywhere
 * (never by zeroing variables); reduced motion stops it outright.
 */
async function theCallGlowBreathesOnlyUnderFullMotion({ page, url }) {
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(url('call-header-connected'));
    await page.getByTestId('call-stage').waitFor({ state: 'visible' });
    assert.deepEqual(await glowAnimations(page), ['call-live-glow'], 'under Full motion the call header does not breathe, so this check measures nothing');
    await page.evaluate(() => document.documentElement.classList.add('lite-motion'));
    assert.deepEqual(await glowAnimations(page), ['call-live-still'], 'under Lite motion the call header still breathes');
    await page.evaluate(() => document.documentElement.classList.remove('lite-motion'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.deepEqual(await glowAnimations(page), [], 'with reduced motion asked for, the call header still moves');
  } finally {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
}

export const MOTION_CHECKS = { theTypingBubbleMovesOnlyAsTheMotionAllows, theCallGlowBreathesOnlyUnderFullMotion };
