/**
 * Opening the page paints either nothing (the dark ground) or the screen it settles on: never text
 * that appears and is then replaced. The owner saw exactly that on work.avarok.net, desktop and
 * phone: index.html's landing text (#static-landing, there for crawlers and no-script readers) was
 * painted for 0.2 s (2 s on a slow phone) and then swapped for the app's own, different screen.
 *
 * Three measurements, Chromium and WebKit, at 1280 px and at 390 px as a phone (touch, mobile UA):
 * 1. The bundle HELD (every /assets/*.js request waits): the first paint is the default look's dark
 *    ground (on <html>, written at build time by src/build/first-paint-html.ts) and
 *    shows no text at all.
 * 2. With scripts off: the landing text is shown, in the theme's type and colour, in the landing's
 *    column. A reader that runs no script still learns what this is.
 * 3. A throttled load (each script 600 ms late; Chromium also at 4x CPU), recorded every animation
 *    frame until the screen has been still for 3 s: no painted text is missing from the settled
 *    screen, no painted text moves, and Chromium reports no layout shift. Overlays (dialogs,
 *    toasts, status banners) are left out: they report the agent's state, which in this world
 *    (no agent, lib/preview-world.mjs) fails a few seconds in, not what the page paints.
 * 4. The same load with the typefaces late as well (each /fonts/ response held 0.5 or 1.5 s, or until the
 *    page has drawn its first text), and with the agent's socket and /version.json answering 800 ms late
 *    (a slow agent check was CI's first suspect): text drawn in
 *    the fallback never moves when the face arrives. Without it a Docker image whose font came in
 *    late moved the landing's heading 43 px in WebKit, while every local run passed.
 * Then how long a member who chose the light theme sees the dark ground (reported, not asserted).
 *
 * Runs against the production bundle (dist/).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { OVERLAYS, RECORD_FRAMES, analyseFrames } from './lib/paint-frames.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const ENGINES = [['chromium', chromium], ['webkit', webkit]];
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEVICES = [
  { label: '1280px', options: { viewport: { width: 1280, height: 800 } } },
  { label: '390px phone', options: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: PHONE_UA } },
];
const THEME_KEY = 'citadel:theme'; // App.tsx's ThemeProvider storageKey
const SCRIPT_DELAY_MS = 600; // a slow network, for the scripts only: the html and stylesheet paint first
// Typefaces late by about the time the bundle takes to start (CI's WebKit moved text when Inter came
// in during the load), and later than the first render, as on a slow or cold connection.
const FONT_DELAYS_MS = [500, 1500];
// And held until the page has drawn text, then released: a face that arrives just after the first text,
// every run, which a fixed delay hits only when it happens to land there.
const AFTER_TEXT = 'after-text';
const SLOW_AGENT_MS = 800;
const CPU_SLOWDOWN = 4;
const STILL_MS = 3000; // the screen has settled once nothing changed for this long
const SETTLE_LIMIT_MS = 45_000;
const ALLOWED_WHILE_LOADING = []; // "/" has no loading text: RouteFallback's only text is screen-reader-only

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${ORIGIN}/`)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** The dark tokens, read off a probe rather than copied, and what #static-landing looks like. */
const LANDING_TEXT = () => {
  const probe = document.createElement('div');
  probe.className = 'dark';
  probe.style.cssText = 'position:absolute;visibility:hidden;background-color:hsl(var(--background));color:hsl(var(--foreground));border-color:hsl(var(--muted-foreground))';
  document.documentElement.appendChild(probe);
  const dark = getComputedStyle(probe);
  const expected = { background: dark.backgroundColor, foreground: dark.color, muted: dark.borderTopColor };
  // The default look paints its ground on <html> and leaves <body> clear; the ground's flat colour is
  // the one the browser's own chrome takes (--m-chrome-color, lib/theme/material/apply-material.ts).
  probe.style.backgroundColor = 'hsl(var(--m-chrome-color))';
  expected.ground = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const ground = getComputedStyle(document.documentElement).backgroundColor;
  const rgb = ground.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  const look = { ground, material: document.documentElement.dataset.material ?? null, luminance: (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 };
  const style = (el) => (el === null ? null : { font: getComputedStyle(el).fontFamily, color: getComputedStyle(el).color, weight: Number(getComputedStyle(el).fontWeight), visibility: getComputedStyle(el).visibility, box: el.getBoundingClientRect().toJSON() });
  return { expected, ...look, h1: style(document.querySelector('#static-landing h1')), p: style(document.querySelector('#static-landing p')), viewport: { width: innerWidth, height: innerHeight } };
};

const inside = (b, v) => b.left >= 16 && b.top >= 0 && b.right <= v.width && b.bottom <= v.height;
const lastFrame = (page) => page.evaluate(() => window.__paintFrames.at(-1) ?? null);

/** 1. The bundle held: html and the render-blocking stylesheet are all the first paint has. */
async function heldFirstPaint(browser, device, at) {
  const context = await browser.newContext(device.options);
  await context.addInitScript(RECORD_FRAMES, OVERLAYS);
  let release;
  const held = new Promise((r) => { release = r; });
  await context.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' });
  await page.waitForFunction(() => document.querySelector('#static-landing') !== null
    && [...document.styleSheets].some((s) => (s.href ?? '').includes('/assets/index-')), null, { timeout: 30_000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const paint = await page.evaluate(LANDING_TEXT);
  const frame = await lastFrame(page);
  record(`${at}: first paint is the default look's dark ground`, paint.material === 'glass' && paint.ground === paint.expected.ground && paint.luminance < 0.2,
    `material ${paint.material}, <html> ${paint.ground}, the look's ground ${paint.expected.ground}`);
  record(`${at}: first paint shows no text`, frame !== null && frame.texts.length === 0,
    frame === null ? 'no frame recorded' : frame.texts.map((e) => e.text).join(' | ').slice(0, 200));
  release();
  await context.close();
}

/** 2. Scripts off: the landing text is what a reader gets, styled like the landing. */
async function withoutScripts(browser, device, at) {
  const context = await browser.newContext({ ...device.options, javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  const paint = await page.evaluate(LANDING_TEXT).catch(() => null);
  // page.evaluate runs even with scripts off (Playwright's own world); the page's scripts do not.
  const ok = paint !== null && paint.h1 !== null && paint.h1.visibility === 'visible'
    && paint.h1.font.includes('SF Pro Display') && paint.h1.color === paint.expected.foreground && paint.h1.weight >= 700
    && paint.p?.font.includes('SF Pro Text') === true && paint.p.color === paint.expected.muted && inside(paint.h1.box, paint.viewport);
  record(`${at}: with scripts off the landing text is shown, in the landing's type, colour and column`, ok, JSON.stringify(paint?.h1 ?? null));
  await context.close();
}

/** 3. A throttled load, every frame recorded until the screen is still; 4. with the typefaces late too. */
async function throttledLoad(browser, name, device, at, fonts = 0, slowAgent = false) {
  const context = await browser.newContext(device.options);
  await context.addInitScript(RECORD_FRAMES, OVERLAYS);
  if (slowAgent) {
    await context.routeWebSocket('**/ws', async (ws) => { await new Promise((r) => setTimeout(r, SLOW_AGENT_MS)); ws.close(); });
    await context.route('**/version.json', async (route) => { await new Promise((r) => setTimeout(r, SLOW_AGENT_MS)); await route.continue(); });
  }
  await context.route('**/assets/*.js', async (route) => { await new Promise((r) => setTimeout(r, SCRIPT_DELAY_MS)); await route.continue(); });
  let releaseFonts = () => undefined;
  const fontsHeld = new Promise((r) => { releaseFonts = r; });
  if (fonts === AFTER_TEXT) await context.route('**/fonts/**', async (route) => { await fontsHeld; await route.continue(); });
  else if (fonts > 0) await context.route('**/fonts/**', async (route) => { await new Promise((r) => setTimeout(r, fonts)); await route.continue(); });
  const page = await context.newPage();
  if (name === 'chromium') await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  // Held fonts hold the load event (index.html preloads them), so that case starts recording at commit.
  await page.goto(`${ORIGIN}/`, { waitUntil: fonts === AFTER_TEXT ? 'commit' : 'load', timeout: 60_000 });
  if (fonts === AFTER_TEXT) {
    await page.waitForFunction(() => (window.__paintFrames ?? []).some((f) => f.texts.length > 0), null, { timeout: 60_000 });
    releaseFonts();
  }
  const started = Date.now();
  let count = -1; let stillSince = Date.now();
  while (Date.now() - stillSince < STILL_MS && Date.now() - started < SETTLE_LIMIT_MS) {
    const n = await page.evaluate(() => window.__paintFrames.length);
    if (n !== count) { count = n; stillSince = Date.now(); }
    await page.waitForTimeout(100);
  }
  const frames = await page.evaluate(() => window.__paintFrames);
  const cls = await page.evaluate(() => window.__paintCls);
  const { final, foreign, shifts } = analyseFrames(frames, { allowed: ALLOWED_WHILE_LOADING });
  console.log(`  ${at}: ${frames.length} frames; settled on "${final.slice(0, 4).join(' | ')}…"`);
  record(`${at}: settles on a screen with text`, final.length > 0, 'the last frame shows no text');
  record(`${at}: every painted text is on the settled screen`, foreign.length === 0,
    foreign.map((f) => `"${f.text.slice(0, 60)}" ${f.from}-${f.until} ms`).join('; '));
  record(`${at}: no painted text moves`, shifts.length === 0,
    shifts.map((s) => `"${s.text.slice(0, 40)}" at ${s.t} ms (${s.from.x},${s.from.y})→(${s.to.x},${s.to.y})`).join('; '));
  if (cls === null) console.log(`  ${at}: layout-shift entries are not reported by this engine; the text positions above stand in`);
  else record(`${at}: no layout shift (CLS ${cls.toFixed(4)})`, cls === 0, `CLS ${cls}`);
  await context.close();
}

/** A member who chose light: the first paint is dark, then the app swaps. How long, reported. */
async function lightThemeSwap(browser, name) {
  const context = await browser.newContext(DEVICES[0].options);
  await context.addInitScript(([key]) => { localStorage.setItem(key, 'light'); }, [THEME_KEY]);
  let release;
  const held = new Promise((r) => { release = r; });
  await context.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' });
  const released = Date.now();
  release();
  await page.waitForFunction(() => document.documentElement.classList.contains('light'), null, { timeout: 60_000 });
  console.log(`  ${name}: a member who chose light sees the dark ground for ${Date.now() - released} ms after the bundle is released`);
  await context.close();
}

async function main() {
  if (!existsSync(join(APP_ROOT, 'dist', 'index.html'))) {
    console.error('\n  dist/ is missing: run `npm run build` first.\n');
    process.exit(1);
  }
  const preview = spawnPreview(APP_ROOT, PORT);
  try {
    if (!(await waitForServer())) throw new Error('vite preview did not start');
    for (const [name, browserType] of ENGINES) {
      const browser = await browserType.launch();
      try {
        for (const device of DEVICES) {
          const at = `${name} ${device.label}`;
          await heldFirstPaint(browser, device, at);
          await withoutScripts(browser, device, at);
          await throttledLoad(browser, name, device, at);
          for (const delay of FONT_DELAYS_MS) await throttledLoad(browser, name, device, `${at}, fonts ${delay} ms late`, delay);
          await throttledLoad(browser, name, device, `${at}, fonts arriving just after the first text`, AFTER_TEXT);
          await throttledLoad(browser, name, device, `${at}, the agent and the build check ${SLOW_AGENT_MS} ms late`, 0, true);
        }
        await lightThemeSwap(browser, name);
      } finally {
        await browser.close();
      }
    }
  } finally {
    preview.kill();
  }
  for (const r of results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : ` -- ${r.detail}`}`);
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length === 0 ? `\nFirst paint: all ${results.length} checks passed.` : `\nFirst paint: ${failed.length} of ${results.length} failed.`);
  process.exit(failed.length === 0 ? 0 : 1);
}

await main();
