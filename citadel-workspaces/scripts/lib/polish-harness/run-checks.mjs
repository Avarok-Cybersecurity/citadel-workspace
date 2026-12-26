/**
 * Runs a set of geometry checks over the harness: every engine, viewport and theme, one fresh page each.
 * The engines come from POLISH_ENGINES (CI installs Chromium only; a machine with WebKit leaves it unset).
 */
import { chromium, webkit } from 'playwright';
import { serveHarness } from './serve.mjs';
import { QUIET_MS, failQuiet, watchQuiet } from '../quiet-limit.mjs';
import { assertParity, newParityContext, pagesMadeBy } from '../ci-parity.mjs';

const AVAILABLE = { chromium, webkit };
// CI installs Chromium only; a machine with WebKit sets POLISH_ENGINES=chromium,webkit (the default).
export const ENGINES = Object.fromEntries(
  (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',').map((name) => {
    if (!AVAILABLE[name]) throw new Error(`POLISH_ENGINES names an engine this gate cannot drive: ${name}`);
    return [name, AVAILABLE[name]];
  }),
);
const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const THEMES = ['light', 'dark'];
/**
 * A check marked `colourBlind` measures only where things are and how they move, which a theme cannot change:
 * dark redefines colours and nothing that takes up space. It runs in the first theme and says so in the second.
 * The frame-by-frame ones hold real time (800 ms a sample, several samples a transition), and measuring them
 * twice is what carried the sweep past its 12 minutes on a slow runner (queue run 48775133635).
 */
const needsTheme = (check, theme) => check.colourBlind !== true || theme === THEMES[0];
/** Reduced motion only: what every geometry gate measured before motions were a dimension. */
const REDUCED_ONLY = [{ name: 'reduced', reducedMotion: 'reduce', tier: 'full' }];

/** `onRan(label, ms)` hears each check that ran, passed or not. */
export function runChecks(CHECKS, onRan = () => {}) {
  return runMatrix(CHECKS, { viewports: VIEWPORTS, motions: REDUCED_ONLY, onRan });
}

const labelOf = (name, engine, viewport, theme, motion) => `${name} [${engine} ${viewport.width}px ${theme}${motion}]`;

/** Every label runChecks reports for `CHECKS`. */
export const labelsOf = (CHECKS) => Object.keys(ENGINES).flatMap((engine) => VIEWPORTS.flatMap((viewport) => THEMES.flatMap((theme) =>
  Object.entries(CHECKS).filter(([, check]) => needsTheme(check, theme)).map(([name]) => labelOf(name, engine, viewport, theme, '')))));

/**
 * WebKit's build for this Playwright (2272) stops answering a page's close at about the 64th page one browser
 * has made, and every later call on that browser then waits for ever at no CPU. Each axe scan makes and closes
 * a page, so the 64th fell wherever the scan count put it (theCalendarTabSaysWhyAndWhatToDo in the full sweep).
 * A browser is relaunched before it has made this many pages, in any context a check gives it (ci-parity.mjs
 * counts them); one rule for every engine keeps the runs alike.
 */
const PAGES_PER_BROWSER = 48;

/**
 * Every motion sample is taken in a tab a second old, whose V8 heap sat at its initial old-generation limit
 * (~18 MB): the first allocations of the motion -- the click's render, the sampler's frames -- tipped it into
 * the tab's first major GC ("allocation limit") 50-80 ms after the click, in every sample. Landing in the
 * click's own frame, it carries the frame past the stall floor with CPU that is the page's, which is the shape
 * of the red in UI run 47019184606 (55 ms at +0, main +21 ms). A member's app has grown its heap long before
 * a click. 64 MB of initial old space leaves no major GC in a sample (0 of 45, from 45 of 45).
 */
const CHROMIUM_ARGS = ['--js-flags=--initial-old-space-size=64'];
const launchEngine = (name, engine) => engine.launch(name === 'chromium' ? { args: CHROMIUM_ARGS } : {});

/**
 * The same run over chosen viewports and motions. A motion is the media preference the context
 * reports and the app's own tier (`lite` sets the class the app's Lite motion sets).
 */
export async function runMatrix(CHECKS, { viewports, motions, onRan = () => {} }) {
  assertParity();
  const quiet = watchQuiet({ limitMs: QUIET_MS, onQuiet: failQuiet });
  quiet.heard('the harness build');
  const harness = await serveHarness();
  let failures = 0;
  try {
    for (const [engineName, engine] of Object.entries(ENGINES)) {
      let browser = await launchEngine(engineName, engine);
      for (const viewport of viewports) {
        for (const theme of THEMES) for (const motion of motions) {
          const newContext = () => newParityContext(browser, { viewport, reducedMotion: motion.reducedMotion });
          let context = await newContext();
          const origin = (scenario) => `${harness.origin}/?s=${scenario}&theme=${theme}&motion=${motion.tier}`;
          const open = async () => {
            const page = await context.newPage();
            // The dev server transforms modules on first request, and WebKit waits on all of them before `load`.
            page.setDefaultNavigationTimeout(90_000);
            page.problems = [];
            page.on('pageerror', (e) => {
              // The whole chat is mounted with no agent behind it, so its own leader probe rejects. That is the
              // absence this scenario is built on, not a defect; any other uncaught error still fails the run.
              if (!e.message.includes('The leader could not say what the agent hosts')) page.problems.push(`pageerror: ${e.message}`);
            });
            return page;
          };
          const attempt = async (page, check) => {
            page.problems.length = 0;
            // The page is shared, so a check that changed the motion preference cannot leave it changed
            // for the next: one left Full motion on and failed two checks that measure Reduced.
            await page.emulateMedia({ reducedMotion: motion.reducedMotion });
            try { await check({ page, url: origin, viewport }); } catch (error) { return error.message; }
            return page.problems[0] ?? null;
          };
          let page = await open();
          for (const [name, check] of Object.entries(CHECKS)) {
            const label = labelOf(name, engineName, viewport, theme, motions === REDUCED_ONLY ? '' : ` ${motion.name}`);
            if (!needsTheme(check, theme)) { console.log(`  --    ${label}: measured in ${THEMES[0]}, no colour in it`); continue; }
            quiet.heard(label);
            if (pagesMadeBy(browser) >= PAGES_PER_BROWSER) {
              await page.close();
              await context.close();
              await browser.close();
              browser = await launchEngine(engineName, engine);
              context = await newContext();
              page = await open();
            }
            const started = Date.now();
            const problem = await attempt(page, check);
            onRan(label, Date.now() - started);
            if (problem === null) console.log(`  ok    ${label}`);
            else { failures += 1; console.error(`  FAIL  ${label}\n        ${problem}`); }
          }
          await page.close();
          await context.close();
        }
      }
      await browser.close();
    }
    quiet.heard('closing the harness');
  } finally {
    await harness.close();
    quiet.stop();
  }
  // A check may judge the whole run once it is over (a rate across every leg), as `afterAll` returning problems.
  for (const [name, check] of Object.entries(CHECKS)) {
    for (const problem of check.afterAll?.() ?? []) { failures += 1; console.error(`  FAIL  ${name} [whole run]\n        ${problem}`); }
  }
  return failures === 0 ? 0 : 1;
}
