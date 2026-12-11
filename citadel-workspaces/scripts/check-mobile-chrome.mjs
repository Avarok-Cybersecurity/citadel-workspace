/**
 * The phone's chrome from the owner's iPhone report (2026-12): the connection strip under what the
 * person opens, the download row in the navigation drawer, the agent page's own way back, and the
 * browser signals that tell the in-page agent the network changed (lib/polish-harness
 * checks-mobile-chrome.mjs). Run as a phone would see it: WebKit as an iPhone, Chromium as a
 * 390px Android phone, Chromium at desktop width (the top bar keeps its chip), and both phones as an
 * installed app, which has no Back button of its own. Neither engine can emulate display-mode
 * (Chromium's CDP refuses the feature), so the installed app is the page's own two signals, set
 * before it loads: matchMedia('(display-mode: standalone)') and iOS's navigator.standalone.
 * POLISH_ENGINES=chromium (CI) runs the Chromium devices only.
 */
import { chromium, devices, webkit } from 'playwright';
import { serveHarness } from './lib/polish-harness/serve.mjs';
import { assertParity, newParityContext } from './lib/ci-parity.mjs';
import { MOBILE_CHROME_CHECKS } from './lib/polish-harness/checks-mobile-chrome.mjs';

const ENGINES = new Set((process.env.POLISH_ENGINES ?? 'chromium,webkit').split(','));
// An Android phone's user agent at the width the owner's report names.
const PHONE = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };
const DEVICES = [
  { name: 'webkit iPhone 13', engine: 'webkit', options: devices['iPhone 13'] },
  { name: 'chromium 390px phone', engine: 'chromium', options: PHONE },
  { name: 'chromium 1280px', engine: 'chromium', options: { viewport: { width: 1280, height: 800 } } },
  { name: 'webkit iPhone 13 installed app', engine: 'webkit', options: devices['iPhone 13'], standalone: true },
  { name: 'chromium 390px installed app', engine: 'chromium', options: PHONE, standalone: true },
];
const LAUNCH = { chromium, webkit };

/** Makes every page report an installed app, as the app reads it (install-prompt-store detectStandalone). */
async function standalone(context) {
  await context.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => (/display-mode:\s*standalone/.test(query) ? { ...real(query), matches: true, media: query } : real(query));
    Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });
  });
}

/** Proves the emulation took on this page: a silent no-op would test a browser tab. */
const isStandalone = (page) => page.evaluate(() => matchMedia('(display-mode: standalone)').matches && navigator.standalone === true);

assertParity();
const harness = await serveHarness();
let failures = 0;
try {
  for (const device of DEVICES.filter((d) => ENGINES.has(d.engine))) {
    const browser = await LAUNCH[device.engine].launch();
    for (const theme of ['light', 'dark']) {
      const context = await newParityContext(browser, { ...device.options, reducedMotion: 'reduce' });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(90_000);
      const problems = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      if (device.standalone) await standalone(context);
      const viewport = page.viewportSize();
      for (const [name, check] of Object.entries(MOBILE_CHROME_CHECKS)) {
        problems.length = 0;
        const url = (scenario) => `${harness.origin}/?s=${scenario}&theme=${theme}&motion=full`;
        let problem = null;
        try {
          await check({ page, url, viewport });
          if (device.standalone && !(await isStandalone(page))) throw new Error('the page did not report an installed app');
        } catch (error) { problem = error.message; }
        problem ??= problems[0] ?? null;
        await context.setOffline(false);
        const label = `${name} [${device.name} ${theme}]`;
        if (problem === null) console.log(`  ok    ${label}`);
        else { failures += 1; console.error(`  FAIL  ${label}\n        ${problem}`); }
      }
      await context.close();
    }
    await browser.close();
  }
} finally {
  await harness.close();
}
process.exit(failures === 0 ? 0 : 1);
