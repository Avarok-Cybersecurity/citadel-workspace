/**
 * A first-time phone user, from an invite link to the step they should be on, in the engines
 * phones run: iPhone in WebKit and Pixel in Chromium, each installed and not (display-mode
 * standalone emulated), plus the in-app browsers a link usually opens in (Instagram, Facebook,
 * LinkedIn, Gmail), an unrecognised browser, and a desktop, which must see the landing page
 * exactly as before. Paths are in lib/mobile-onboarding-world.mjs.
 *
 * Every onboarding screen reached is also audited, in dark and light, with reduced motion on:
 * axe (WCAG 2.2 AA), no sideways scroll, and every control at least 44x44 CSS px (24 for the
 * desktop's mouse, WCAG 2.2's target size).
 *
 * Production bundle, agent port pinned closed and the in-page agent's module refused
 * (lib/preview-world.mjs): no agent, no stack, no account.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { spawnPreview, withoutTheInPageAgent } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { newParityContext, assertParity } from './lib/ci-parity.mjs';
import { PATHS, standaloneInit } from './lib/mobile-onboarding-world.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const MIN_TARGET = 44;
/** A mouse needs less: WCAG 2.2 AA's target size (2.5.8), the floor check:mobile holds every width to. */
const POINTER_MIN_TARGET = 24;
const THEMES = ['dark', 'light'];

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`${ORIGIN}/`)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** In the page: sideways overflow, and controls inside the onboarding surface under the floor. */
function measure(min) {
  const root = document.documentElement;
  const surface = document.querySelector('[data-testid="mobile-onboarding"]') ?? document.body;
  const small = [...surface.querySelectorAll('button,a,input,[role="button"]')]
    .filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && (box.width < min || box.height < min);
    })
    .map((el) => {
      const box = el.getBoundingClientRect();
      return `${el.tagName}"${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${Math.round(box.width)}x${Math.round(box.height)}`;
    });
  return { overflow: root.scrollWidth - root.clientWidth, small };
}

/** Settle animations, then measure. A colour read mid-transition is fiction. */
async function settle(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

function helpers(theme, device) {
  // Phones are held to 44px; the desktop path, a mouse, to WCAG's 24px. With no agent its landing
  // has the pill under the header ("Can’t reach Citadel Agent"), a 24px button.
  const minTarget = device.hasTouch ? MIN_TARGET : POINTER_MIN_TARGET;
  return {
    record,
    origin: (path) => `${ORIGIN}${path}`,
    audit: async (page, screen, scope) => {
      const label = `${screen} (${theme})`;
      await settle(page);
      const painted = await page.evaluate(() => document.documentElement.className);
      record(`${label}: rendered in the ${theme} theme`, painted.split(/\s+/).includes(theme), `html class "${painted}"`);
      const { overflow, small } = await page.evaluate(measure, minTarget);
      record(`${label}: no sideways scroll`, overflow <= 0, overflow > 0 ? `${overflow}px` : '');
      record(`${label}: every control is at least ${minTarget}px`, small.length === 0, small.slice(0, 4).join('; '));
      const { violations } = await new AxeBuilder({ page }).include(scope).withTags(WCAG).analyze();
      record(`${label}: axe finds nothing`, violations.length === 0,
        violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`).join(' | '));
    },
  };
}

async function runPath(browsers, path, theme) {
  const browser = browsers[path.engine];
  const context = await newParityContext(browser, {
    ...path.device,
    ...(path.userAgent ? { userAgent: path.userAgent } : {}),
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  // No agent of either kind, as the header says: with the in-page agent left to start, a path
  // measured whichever of "an agent answered" and "none did" the machine produced. It ran here and
  // failed on CI, so the iPhone landing passed only on CI and the desktop landing only here.
  await withoutTheInPageAgent(context);
  if (path.engine === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await context.addInitScript((t) => { localStorage.setItem('citadel:theme', t); }, theme);
  if (path.installed) await context.addInitScript(standaloneInit, path.engine === 'webkit');
  const page = await context.newPage();
  // What the page said, printed only if this path fails: a CI-only failure is otherwise a bare
  // geometry line with nothing about why the page got there.
  const said = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') said.push(`console.${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => said.push(`pageerror: ${e.message}`));
  const before = results.length;
  try {
    await page.goto(`${ORIGIN}${path.start}`, { waitUntil: 'domcontentloaded' });
    const reached = await path.run(page, helpers(theme, path.device), context);
    record(`${path.name} (${theme}): reaches ${path.expect}`, reached === path.expect, reached === path.expect ? '' : `reached ${reached}`);
  } catch (error) {
    record(`${path.name} (${theme}): ran to completion`, false,
      error instanceof Error ? error.message.split('\n').slice(0, 4).map((l) => l.trim()).join(' | ') : String(error));
  } finally {
    if (results.slice(before).some((r) => !r.ok) && said.length > 0) {
      console.log(`\n  ${path.name} (${theme}) failed; what its page said (last 25 of ${said.length}):`);
      for (const line of said.slice(-25)) console.log(`    ${line.slice(0, 400)}`);
    }
    await context.close();
  }
}

async function main() {
  if (!existsSync(join(APP_ROOT, 'dist', 'index.html'))) {
    console.error('\n  dist/ is missing — run `npm run build` first.\n');
    process.exit(1);
  }
  const preview = spawnPreview(APP_ROOT, PORT);
  if (!(await waitForServer())) {
    preview.kill();
    console.error('\n  vite preview did not start.\n');
    process.exit(1);
  }
  assertParity();
  const browsers = { chromium: await chromium.launch(), webkit: await webkit.launch() };
  try {
    for (const theme of THEMES) for (const path of PATHS) await runPath(browsers, path, theme);
  } finally {
    await Promise.all(Object.values(browsers).map((b) => b.close()));
    preview.kill();
  }

  // A path that threw reports "ran to completion" instead of "reaches": count the reaches.
  const expected = PATHS.length * THEMES.length;
  const reachedRows = results.filter((r) => / reaches /.test(r.name)).length;
  record(`every path reported where it got to (${expected})`, reachedRows === expected, `${reachedRows} did`);
  const width = Math.max(...results.map((r) => r.name.length));
  console.log(`\n  Phone onboarding — ${ORIGIN} (production bundle; WebKit and Chromium)\n`);
  for (const r of results) console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
  if (results.some((r) => !r.ok)) {
    console.error('\n  Phone onboarding checks failed.\n');
    process.exit(1);
  }
  console.log(`\n  All ${results.length} phone onboarding checks passed.\n`);
}

await main();
