#!/usr/bin/env node
/**
 * The two loaders (src/components/loading) in a real browser, on their harness (lib/loader-harness),
 * in Chromium and WebKit, dark and light, at 1280 and 390 wide. jsdom runs no animation, so this is
 * where the motion is held to what was agreed:
 *   - nothing is drawn for the first 200 ms, then it fades in, and never appears at once;
 *   - only transform and opacity move; Lite moves opacity alone; reduced motion (the system's, and
 *     the setting's) keeps the arrival's fade and holds everything else still;
 *   - a loader that goes while it is fading in turns round from where it was, and a full-screen one
 *     that follows goes on from there;
 *   - a slow load says so, and the words fit at every width.
 * `--shots <dir>` also writes a screenshot of each scene. No agent: its addresses are refused.
 */
import { chromium, webkit } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'loader-harness');
const ENGINES = { chromium, webkit };
const SCENES = ['workspace', 'workspace-first', 'route', 'connecting', 'connected', 'connect-failed', 'app', 'app-low', 'files', 'files-failed', 'docs', 'first-screen', 'allow-access', 'approval', 'small'];
const SLOW = ['workspace', 'app', 'app-low'];
const WIDTHS = [{ name: '1280', viewport: { width: 1280, height: 800 } }, { name: '390', viewport: { width: 390, height: 844 } }];
const LONG_MS = 15_000; // Conduit.tsx
const ARRIVED_MS = 1200;
const AGENT_ADDRESSES = /^(wss?|https?):\/\/((127\.0\.0\.1|localhost):12345|([^/]*\.)?local\.avarok\.net)\b/;

const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt === -1 ? null : process.argv[shotsAt + 1];
if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });

const failures = [];
let checks = 0;
const check = (ok, what) => { checks += 1; if (!ok) failures.push(what); };

/** In the page: every loader's opacity with all animations held at `ms`, as the eye would see it then. */
const opacityAt = (page, ms) => page.evaluate((at) => {
  for (const a of document.getAnimations()) { a.pause(); a.currentTime = at; }
  return [...document.querySelectorAll('.conduit-mark, .trace, .conduit-words')].map((el) => Number(getComputedStyle(el).opacity));
}, ms);

/** In the page: which properties each loader's running animations change. */
const moving = (page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.effect?.target?.closest('[data-loader], .conduit') && a.effect.getComputedTiming().iterations === Infinity)
  .flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p)))));

/** In the page: how much of each loader is inside the window and everything that clips it. */
const inSight = (page) => page.evaluate(() => Promise.all([...document.querySelectorAll('.conduit-mark, .trace')].map((el) => new Promise((seen) => {
  new IntersectionObserver(([e], watch) => { watch.disconnect(); seen(e.intersectionRatio); }).observe(el);
}))));

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function open(browser, origin, scene, { viewport, mode = 'dark', motion = null, reducedMotion = 'no-preference' }) {
  const context = await browser.newContext({ viewport, reducedMotion, deviceScaleFactor: 2 });
  await context.route(AGENT_ADDRESSES, (route) => route.abort());
  await context.routeWebSocket(AGENT_ADDRESSES, (ws) => ws.close());
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(`${origin}/?scene=${scene}&mode=${mode}${motion === null ? '' : `&motion=${motion}`}`);
  await page.waitForFunction((s) => document.documentElement.dataset.harnessScene === s, scene);
  await page.locator('[data-loader]').first().waitFor({ state: 'attached' });
  return page;
}

async function looks(browser, engine, origin) {
  for (const mode of ['dark', 'light']) for (const { name, viewport } of WIDTHS) for (const scene of SCENES) {
    const where = `${engine} ${scene} (${mode}) @${name}`;
    const page = await open(browser, origin, scene, { viewport, mode });
    const [before, during, after] = [await opacityAt(page, 199), await opacityAt(page, 420), await opacityAt(page, ARRIVED_MS)];
    check(before.every((o) => o === 0), `${where}: something is drawn within 200 ms (${before})`);
    check(during.some((o) => o > 0 && o < 1), `${where}: it does not fade in (${during})`);
    check(after.every((o) => o === 1), `${where}: it has not arrived after ${ARRIVED_MS} ms (${after})`);
    check((await moving(page)).every((p) => p === 'transform' || p === 'opacity'), `${where}: more than transform and opacity move`);
    check((await inSight(page)).every((part) => part > 0.99), `${where}: a loader is nowhere to be seen`);
    check(await overflow(page) <= 0, `${where}: it overflows sideways`);
    if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `${scene}-${mode}-${name}-${engine}.png`) });
    if (SLOW.includes(scene)) {
      await page.clock.fastForward(LONG_MS + 100);
      await page.locator('.conduit[data-state="long"]').waitFor({ timeout: 5_000 });
      await opacityAt(page, ARRIVED_MS);
      const clipped = await page.evaluate(() => [...document.querySelectorAll('.conduit-words, .conduit button')].some((el) => {
        const [b, room] = [el.getBoundingClientRect(), (el.closest('.app-skeleton') ?? document.documentElement).getBoundingClientRect()];
        return b.top < room.top - 1 || b.bottom > room.bottom + 1;
      }));
      check(!clipped, `${where}: slow, its words do not fit`);
      if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `${scene}-slow-${mode}-${name}-${engine}.png`) });
    }
    await page.context().close();
  }
}

async function motionTiers(browser, engine, origin) {
  const viewport = WIDTHS[0].viewport;
  for (const scene of ['workspace', 'small']) {
    const lite = await open(browser, origin, scene, { viewport, motion: 'lite-motion' });
    const inLite = await moving(lite);
    check(inLite.length > 0 && inLite.every((p) => p === 'opacity'), `${engine} ${scene}: Lite moves ${[...new Set(inLite)]}`);
    await lite.context().close();
    for (const still of [{ reducedMotion: 'reduce' }, { motion: 'reduce-motion' }]) {
      const where = `${engine} ${scene}, ${Object.values(still)[0]}`;
      const page = await open(browser, origin, scene, { viewport, ...still });
      const at = [await opacityAt(page, 199), await opacityAt(page, 420), await opacityAt(page, ARRIVED_MS)];
      check(at[0].every((o) => o === 0) && at[1].some((o) => o > 0 && o < 1) && at[2].every((o) => o === 1), `${where}: the arrival is not a fade (${at.join(' | ')})`);
      check((await moving(page)).length === 0, `${where}: something goes on moving`);
      const shown = await page.evaluate(() => [...document.querySelectorAll('.bead, .trace-stroke, .trace-arrow')].map((el) => Number(getComputedStyle(el).opacity)));
      check(shown.every((o) => o > 0), `${where}: a part of the still mark is not drawn (${shown})`);
      await page.context().close();
    }
  }
}

async function handsOver(browser, engine, origin) {
  const page = await open(browser, origin, 'hand-over', { viewport: WIDTHS[0].viewport });
  const reached = (await opacityAt(page, 380))[0];
  const turned = await page.evaluate(async () => {
    window.loaderHarnessShow('page');
    await new Promise((r) => { const look = () => (document.querySelector('[data-testid="page"]') ? r() : queueMicrotask(() => setTimeout.call(window, look, 0))); look(); });
    const still = document.querySelector('.conduit-still');
    return still === null ? null : still.getAnimations()[0].effect.getKeyframes().map((k) => Number(k.opacity));
  });
  check(reached > 0 && reached < 1 && turned !== null && Math.abs(turned[0] - reached) < 0.02 && turned[1] === 0, `${engine}: a loader at ${reached} turns round from ${turned}`);
  await page.waitForFunction(() => document.querySelector('.conduit-still') === null, null, { timeout: 5_000 });
  await page.evaluate(() => window.loaderHarnessShow('loading'));
  await page.locator('.conduit-mark').waitFor({ state: 'attached' });
  const before = (await opacityAt(page, 500)).at(0);
  await page.evaluate(() => window.loaderHarnessShow('next'));
  await page.locator('.conduit [aria-valuenow="60"]').waitFor({ state: 'attached' });
  const on = await page.evaluate(() => {
    const mark = document.querySelector('.conduit-mark');
    const arrival = mark.getAnimations()[0];
    arrival.pause(); arrival.currentTime = 0;
    return { opacity: Number(getComputedStyle(mark).opacity), stills: document.querySelectorAll('.conduit-still').length };
  });
  check(Math.abs(on.opacity - before) < 0.1 && on.stills === 0, `${engine}: the next loader goes on from ${before} at ${on.opacity}, over ${on.stills} still(s)`);
  await page.context().close();
}

const harness = await serveHarness(ROOT);
try {
  for (const [engine, type] of Object.entries(ENGINES)) {
    const browser = await type.launch();
    try {
      await looks(browser, engine, harness.origin);
      await motionTiers(browser, engine, harness.origin);
      await handsOver(browser, engine, harness.origin);
    } finally {
      await browser.close();
    }
  }
} finally {
  await harness.close();
}
if (failures.length > 0) {
  console.error(`\n  Loaders: ${failures.length} of ${checks} checks failed\n${failures.map((f) => `  - ${f}`).join('\n')}\n`);
  process.exit(1);
}
console.log(`\n  Loaders: ${checks} checks passed in ${Object.keys(ENGINES).join(' and ')}.\n`);
