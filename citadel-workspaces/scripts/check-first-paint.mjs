/**
 * The page's first paint, before any script runs, is the default look (textured glass, Mist, dark:
 * its ground on <html>, written there at build time by src/build/first-paint-html.ts), and the landing text
 * index.html carries for crawlers and no-JS readers is styled like the landing: not a white page of
 * black text that blinks to the app once the bundle runs, as the owner saw in Safari and on desktop.
 *
 * The bundle is HELD (every /assets/*.js request waits), so what is measured is the first paint:
 * html, the render-blocking stylesheet and nothing else. Then the bundle is released and the
 * hand-off is measured: the layout shift across it (Chromium; WebKit reports none), where the
 * app's hero text lands against the static text, and how long a member who chose the light theme
 * sees the dark ground before the app swaps it (reported, not asserted).
 *
 * Chromium and WebKit, at 390 and 1280 px wide. Runs against the production bundle (dist/).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { spawnPreview, withoutTheInPageAgent } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const ENGINES = [['chromium', chromium], ['webkit', webkit]];
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
const THEME_KEY = 'citadel:theme'; // App.tsx's ThemeProvider storageKey
// The hand-off target is the hero only where the landing shows it: a phone meets the mobile
// onboarding gate first, so the hero's position is compared on the desktop width.
const HERO_WIDTH = 1280;
const CLS_LIMIT = 0.1; // Web Vitals' "good"

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${ORIGIN}/`)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Every layout shift from the first frame, buffered, read back as window.__cls. */
const OBSERVE_SHIFTS = () => {
  // An engine without layout-shift entries (WebKit) reports none: null, never a zero it did not measure.
  if (!(PerformanceObserver.supportedEntryTypes ?? []).includes('layout-shift')) { window.__cls = null; return; }
  window.__cls = 0;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { window.__cls = null; }
};

/** What the first paint shows, read in the page; the dark tokens are read off a probe, not copied. */
const FIRST_PAINT = () => {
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
  const h1 = document.querySelector('#static-landing h1');
  const p = document.querySelector('#static-landing p');
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  const ground = getComputedStyle(document.documentElement).backgroundColor;
  const rgb = ground.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  return {
    expected,
    ground,
    material: document.documentElement.dataset.material ?? null,
    luminance: (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255,
    h1: h1 === null ? null : { font: getComputedStyle(h1).fontFamily, color: getComputedStyle(h1).color, weight: Number(getComputedStyle(h1).fontWeight), box: box(h1) },
    p: p === null ? null : { font: getComputedStyle(p).fontFamily, color: getComputedStyle(p).color, box: box(p) },
    viewport: { width: innerWidth, height: innerHeight },
  };
};

/** Opens "/" with the bundle held; returns the page and the release. */
async function openHeld(context) {
  let release;
  const held = new Promise((r) => { release = r; });
  await context.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' });
  // The render-blocking stylesheet is what the first paint waits for; once it is in, that paint is
  // the html plus it, and nothing else can run.
  await page.waitForFunction(() => document.querySelector('#static-landing') !== null
    && [...document.styleSheets].some((s) => (s.href ?? '').includes('/assets/index-')), null, { timeout: 30_000 });
  return { page, release };
}

const inside = (b, v) => b.left >= 0 && b.top >= 0 && b.right <= v.width && b.bottom <= v.height;

async function firstPaint(name, browserType) {
  const browser = await browserType.launch();
  try {
    for (const viewport of VIEWPORTS) {
      const at = `${name} ${viewport.width}px`;
      const context = await browser.newContext({ viewport });
      await withoutTheInPageAgent(context);
      await context.addInitScript(OBSERVE_SHIFTS);
      const { page, release } = await openHeld(context);
      const paint = await page.evaluate(FIRST_PAINT);
      record(`${at}: first paint is the default look's dark ground`, paint.material === 'glass' && paint.ground === paint.expected.ground && paint.luminance < 0.2,
        `material ${paint.material}, <html> ${paint.ground}, the look's ground ${paint.expected.ground}`);
      record(`${at}: the landing text is in the theme's type and colour`, paint.h1 !== null
        && paint.h1.font.includes('SF Pro Display') && paint.h1.color === paint.expected.foreground && paint.h1.weight >= 700
        && paint.p?.font.includes('SF Pro Text') === true && paint.p.color === paint.expected.muted,
        paint.h1 === null ? 'no #static-landing h1' : `h1 ${paint.h1.font} ${paint.h1.color} ${paint.h1.weight}; p ${paint.p?.font} ${paint.p?.color}, muted ${paint.expected.muted}`);
      // Inside the viewport, and in the landing's column: off the edge by its padding, not flush to it.
      record(`${at}: the landing heading is inside the viewport, in the landing's column`, paint.h1 !== null && inside(paint.h1.box, paint.viewport) && paint.h1.box.left >= 16,
        paint.h1 === null ? '' : JSON.stringify(paint.h1.box));

      release();
      await page.waitForFunction(() => document.querySelector('#static-landing') === null, null, { timeout: 60_000 });
      if (viewport.width === HERO_WIDTH) {
        const hero = page.getByRole('heading', { level: 1 }).first();
        await hero.waitFor({ state: 'visible', timeout: 30_000 });
        const heroBox = await hero.boundingBox();
        const dx = Math.abs((heroBox?.x ?? Infinity) - paint.h1.box.left);
        console.log(`  ${at}: static heading at (${paint.h1.box.left}, ${paint.h1.box.top}), the hero's at (${heroBox?.x}, ${heroBox?.y})`);
        record(`${at}: the hero's text starts where the static text did`, dx <= 2, `left ${paint.h1.box.left} → ${heroBox?.x}; top ${paint.h1.box.top} → ${heroBox?.y}`);
      }
      // Settled: every shift the hand-off caused has been reported.
      await page.waitForTimeout(1000);
      const cls = await page.evaluate(() => window.__cls);
      if (cls === null) console.log(`  ${at}: layout shift is not reported by this engine`);
      else record(`${at}: the hand-off does not shift the layout (CLS ${cls.toFixed(4)})`, cls <= CLS_LIMIT, `CLS ${cls}`);
      await context.close();
    }

    // A member who chose light: the first paint is dark, then the app swaps. How long, reported.
    const context = await browser.newContext({ viewport: VIEWPORTS[1] });
    await withoutTheInPageAgent(context);
    await context.addInitScript(([key]) => { localStorage.setItem(key, 'light'); }, [THEME_KEY]);
    const { page, release } = await openHeld(context);
    const released = Date.now();
    release();
    await page.waitForFunction(() => document.documentElement.classList.contains('light'), null, { timeout: 60_000 });
    console.log(`  ${name}: a member who chose light sees the dark ground for ${Date.now() - released} ms after the bundle is released`);
    await context.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!existsSync(join(APP_ROOT, 'dist', 'index.html'))) {
    console.error('\n  dist/ is missing: run `npm run build` first.\n');
    process.exit(1);
  }
  const preview = spawnPreview(APP_ROOT, PORT);
  try {
    if (!(await waitForServer())) throw new Error('vite preview did not start');
    for (const [name, browserType] of ENGINES) await firstPaint(name, browserType);
  } finally {
    preview.kill();
  }
  for (const r of results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : ` -- ${r.detail}`}`);
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length === 0 ? `\nFirst paint: all ${results.length} checks passed.` : `\nFirst paint: ${failed.length} of ${results.length} failed.`);
  process.exit(failed.length === 0 ? 0 : 1);
}

await main();
