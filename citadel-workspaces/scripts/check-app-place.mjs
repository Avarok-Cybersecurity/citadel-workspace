/**
 * An app's place around the app itself, in a real browser at 1440 and 390 px, light and dark
 * (lib/app-page-harness: the shipped page pane, runtime, worker and session port; the committed
 * synchronized.work module; the agent and server stood in, held back by scene.ts):
 *
 *  1. while the member's identity is locked, the workspace's panel is in the place, the app under it
 *     cannot be reached, and the app is told nothing; the password is asked for in a dialog over the
 *     whole page, where no app draws, and no app gets what is typed, pointed at or pasted meanwhile;
 *  2. a wrong password says so; the right one, by keyboard alone, connects the app without a reload;
 *  3. an unlock in another window connects it here too;
 *  4. while the app loads there is a skeleton, "Try again" once it takes long, and the canvas is
 *     where it was when it goes; a load that fails says so, and "Try again" starts the app;
 *  5. the frame says who can open the app and what each of them sees;
 *  6. every control is at least 44 px, nothing runs past the edge, axe finds nothing serious.
 *
 * APP_PLACE_SHOTS=<folder> keeps a picture of every state. POLISH_ENGINES picks the engines.
 * Offline: a request that leaves the harness's own server is blocked, and fails the check.
 */
import * as playwright from 'playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { ledger, until } from './lib/app-page-harness/probe.mjs';
import { asksOverThePage, connectsByItself, fits, isLocked, loads, retriesAFailedLoad, saysWhoSees, unlocksByKeyboard } from './lib/app-page-harness/checks-place.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'app-page-harness');
const ENGINES = (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',');
const VIEWPORTS = [
  { name: '1440', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  { name: '390', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true },
];
const SHOTS = process.env.APP_PLACE_SHOTS;

const { state, check } = ledger();
const harness = await serveHarness(ROOT);

async function scene(browser, engine, v, theme, query, steps) {
  const label = `${engine} ${v.name} ${theme}`;
  const context = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: v.deviceScaleFactor, hasTouch: v.hasTouch === true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const wrong = [];
  await page.route('**/*', (route) => {
    if (/^(blob|data):/.test(route.request().url()) || route.request().url().startsWith(`${harness.origin}/`)) return route.continue();
    wrong.push(route.request().url());
    return route.abort();
  });
  page.on('pageerror', (e) => wrong.push(String(e)));
  await page.goto(`${harness.origin}/?theme=${theme}&${query}`);
  await page.evaluate(() => document.fonts.ready);
  const shot = async (name) => { if (SHOTS !== undefined) await page.screenshot({ path: resolve(SHOTS, `${name}-${v.name}-${theme}-${engine}.png`) }); };
  await steps(page, label, shot);
  check(wrong.length === 0, `${label} ${query}: no request left the harness and nothing threw${wrong.length ? `: ${wrong.slice(0, 3).join(' | ')}` : ''}`);
  await context.close();
}

async function locked(page, label, shot) {
  if (!await isLocked(page, label, check)) return;
  await saysWhoSees(page, label, check);
  await fits(page, `${label} locked`, check);
  await shot('locked');
  await asksOverThePage(page, label, check);
  await fits(page, `${label} asked`, check);
  await shot('asked');
  await unlocksByKeyboard(page, label, check, () => shot('wrong-password'));
  await fits(page, `${label} connected`, check);
  await shot('connected');
}

async function elsewhere(page, label) {
  if (!await isLocked(page, label, check)) return;
  await page.evaluate(() => window.__page.unlockElsewhere());
  await connectsByItself(page, `${label}: an unlock in another window`, check);
}

async function slow(page, label, shot) {
  await loads(page, label, check, shot);
  await fits(page, `${label} slow`, check);
}

async function failed(page, label, shot) {
  await until(page, () => document.querySelector('[data-testid="app-error-screen"]') !== null, undefined, 20_000);
  await fits(page, `${label} failed`, check);
  await shot('failed');
  await retriesAFailedLoad(page, label, check);
}

try {
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      for (const v of VIEWPORTS) {
        for (const theme of ['light', 'dark']) {
          await scene(browser, engine, v, theme, 'identity=locked', locked);
          await scene(browser, engine, v, theme, 'load=held', slow);
          await scene(browser, engine, v, theme, 'load=fail', failed);
        }
      }
      await scene(browser, engine, VIEWPORTS[0], 'light', 'identity=locked', elsewhere);
    } finally {
      await browser.close();
    }
  }
} finally {
  await harness.close();
}
if (state.failures > 0) {
  console.error(`\n${state.failures} of ${state.failures + state.passes} app place check(s) failed:\n${state.failed.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`\nAll ${state.passes} app place checks passed (${ENGINES.join(', ')}).`);
