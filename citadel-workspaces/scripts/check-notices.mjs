/**
 * What waits for the person's answer above the page: the notifications question and group
 * invitations (lib/polish-harness checks-notices.mjs), and what the update banner says and does about a
 * message that has not gone (checks-unsent.mjs), as a phone and a computer show them: WebKit
 * as an iPhone (one new enough for web notifications: iOS 16.4), Chromium at 360, 390 and 1280px, light and dark. POLISH_ENGINES=chromium (CI) runs
 * the Chromium devices only; `--shots <dir>` also saves each scenario's picture.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { serveHarness } from './lib/polish-harness/serve.mjs';
import { assertParity, newParityContext } from './lib/ci-parity.mjs';
import { NOTICE_CHECKS } from './lib/polish-harness/checks-notices.mjs';
import { UNSENT_CHECKS } from './lib/polish-harness/checks-unsent.mjs';

const ENGINES = new Set((process.env.POLISH_ENGINES ?? 'chromium,webkit').split(','));
const android = (width, height) => ({ ...devices['Pixel 7'], viewport: { width, height } });
const DEVICES = [
  { name: 'webkit iPhone 15', engine: 'webkit', options: devices['iPhone 15'] },
  { name: 'chromium 360px', engine: 'chromium', options: android(360, 740) },
  { name: 'chromium 390px', engine: 'chromium', options: android(390, 844) },
  { name: 'chromium 1280px', engine: 'chromium', options: { viewport: { width: 1280, height: 800 } } },
];
const LAUNCH = { chromium, webkit };
const SHOT = { 'notices-ask': 'notification-ask', 'notices-reminder': 'notification-ask', 'notices-blocked': 'notification-ask', 'notices-iphone-tab': 'notification-ask', 'notices-invite': 'group-invite-card', 'notices-invites': 'group-invite-card', 'notices-invite-joining': 'group-invite-card', 'notices-invite-failed': 'group-invite-card', 'notices-both': 'group-invite-card' };

const at = process.argv.indexOf('--shots');
const shots = at === -1 ? null : process.argv[at + 1];
if (shots !== null) await mkdir(shots, { recursive: true });

assertParity();
const harness = await serveHarness();
let failures = 0;
try {
  for (const device of DEVICES.filter((d) => ENGINES.has(d.engine))) {
    const browser = await LAUNCH[device.engine].launch();
    for (const theme of ['light', 'dark']) {
      const url = (scenario) => `${harness.origin}/?s=${scenario}&theme=${theme}&motion=full`;
      for (const [name, check] of Object.entries({ ...UNSENT_CHECKS, ...NOTICE_CHECKS })) {
        // A context each: the answers are kept in the browser's storage, and shared by its windows.
        const context = await newParityContext(browser, { ...device.options, reducedMotion: 'reduce' });
        const page = await context.newPage();
        page.setDefaultNavigationTimeout(90_000);
        const problems = [];
        page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
        let problem = null;
        try { await check({ page, url, viewport: page.viewportSize() }); } catch (error) { problem = error.message; }
        problem ??= problems[0] ?? null;
        const label = `${name} [${device.name} ${theme}]`;
        if (problem === null) console.log(`  ok    ${label}`);
        else { failures += 1; console.error(`  FAIL  ${label}\n        ${problem}`); }
        await context.close();
      }
      if (shots !== null) await picture(browser, device, theme, url);
    }
    await browser.close();
  }
} finally {
  await harness.close();
}
process.exit(failures === 0 ? 0 : 1);

async function picture(browser, device, theme, url) {
  for (const [scenario, testid] of Object.entries(SHOT)) {
    const context = await newParityContext(browser, { ...device.options, reducedMotion: 'reduce', ...(scenario === 'notices-iphone-tab' ? { userAgent: devices['iPhone 15'].userAgent } : {}) });
    const page = await context.newPage();
    // A phone asks the question only where no chat is open.
    await page.goto(url(testid === 'notification-ask' && page.viewportSize().width < 768 ? `${scenario}&open=page` : scenario));
    await page.getByTestId(testid).first().waitFor({ state: 'visible' });
    await page.screenshot({ path: join(shots, `${scenario}-${device.name.replace(/\s+/g, '-')}-${theme}.png`) });
    await context.close();
  }
}
