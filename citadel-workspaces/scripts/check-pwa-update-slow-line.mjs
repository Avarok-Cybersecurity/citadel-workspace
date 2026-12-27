/**
 * Verifies that ONE press of Reload lands on the new build however long its download takes, and that
 * the banner never says the update did not finish while it is downloading.
 *
 * Reported from the live site: the update got near its end, said it had not finished, and Try again
 * then worked. The page gave the whole install 30 s, and the worker, asking for one file at a time,
 * took about that long; it finished behind the banner, so the second press found it waiting.
 *
 * Every file is new here and the server holds each one (lib/pwa-slow-deploy.mjs). Three legs:
 * - an ordinary line, where one file at a time would take well over 30 s: the worker's downloads
 *   overlap, and the whole update is over inside those 30 s. The new worker is also what a page of
 *   the build BEFORE this one waits for, so this is what that page's press gets.
 * - a slow line, where even overlapping downloads take longer than that: the page waits for as long
 *   as they keep coming.
 * - a line that drops half-way and comes back, the browser "online" throughout, as behind a phone's
 *   hotspot. The banner may say so meanwhile; the update goes on by itself, from what it had stored.
 *
 * `--page=<dist>` serves that build as the one running, deploying this one's download script: an
 * older page with the new worker. Only the first leg means anything then.
 */
import { cp, readFile, writeFile, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { freePort } from './lib/free-port.mjs';
import { serveStatic } from './lib/static-dist-server.mjs';
import { assertDistServesItsWasmClient } from './lib/dist-wasm-client.mjs';
import { DEPLOY_MARKER } from './lib/pwa-deploy.mjs';
import { deployEveryFileAnew, fillDeployment, slowPrecache } from './lib/pwa-slow-deploy.mjs';
import { idleOldWorkers } from './lib/pwa-idle-worker.mjs';
import { signInAnotherTab } from './lib/pwa-signed-in.mjs';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PAGE_DIST = resolve(process.argv.find((a) => a.startsWith('--page='))?.slice('--page='.length) ?? DIST);
const STEP_TIMEOUT_MS = 30_000;
/** What a page gave the whole install before it waited for the bytes instead (SW_INSTALL_MS). */
const OLD_PAGE_LIMIT_S = 30;
/** The line drops this long after the press, and for this long. */
const DROPS_AFTER_MS = 6_000;
const DOWN_FOR_MS = 10_000;
/** The banner is clear again this soon after the download carries on. */
const CLEARS_WITHIN_MS = 1_000;
/** Past any download here, so a leg that never finishes ends. */
const LANDS_WITHIN_MS = 180_000;
/** The agent on this machine is nobody's business here, and what it holds would change the banner. */
const AGENT = /(127\.0\.0\.1|localhost):12345|local\.avarok\.net/;

const results = [];

async function leg(name, delayMs, { insideTheOldLimit, drops }) {
  const record = (what, ok, detail = '') => results.push({ name: `[${name}] ${what}`, ok, detail });
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const root = await mkdtemp(join(tmpdir(), 'pwa-update-slow-'));
  await cp(PAGE_DIST, root, { recursive: true });
  await fillDeployment(root);
  const line = slowPrecache(origin, delayMs);
  const server = await serveStatic(root, port, origin, line.delay);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.route(AGENT, (route) => route.abort());
    await context.routeWebSocket(AGENT, (ws) => ws.close());
    const page = await context.newPage();
    await idleOldWorkers(context, page);
    let saidFailed = 0;
    let clearedAt = null;
    await page.exposeBinding('__updateSaidFailed', (_source, says) => { if (says) { saidFailed += 1; clearedAt = null; } else clearedAt = Date.now(); });
    await page.addInitScript(() => {
      let failed = false;
      new MutationObserver(() => {
        const now = document.querySelector('[data-testid="deploy-banner"][data-failed]') !== null;
        if (now !== failed) window.__updateSaidFailed(now);
        failed = now;
      }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-failed'] });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: STEP_TIMEOUT_MS });
    await signInAnotherTab(page, STEP_TIMEOUT_MS);

    const versionPath = join(root, 'version.json');
    const deployed = await readFile(versionPath, 'utf8');
    const changed = await deployEveryFileAnew(root, DIST);
    line.start();
    await writeFile(versionPath, JSON.stringify({ ...JSON.parse(deployed), entry: '/assets/index-deployed.js' }));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const press = page.getByTestId('deploy-reload');
    await press.waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS });
    let navigations = 0;
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations += 1; });
    await writeFile(versionPath, deployed); // what the reloaded page will compare itself with
    const pressedAt = Date.now();
    await press.click();
    if (drops) {
      await page.waitForTimeout(DROPS_AFTER_MS);
      line.drop();
      await page.waitForTimeout(DOWN_FOR_MS);
      line.back();
    }

    const landed = await page
      .waitForFunction(
        (m) => document.querySelector('meta[name="x-deploy-marker"]')?.getAttribute('content') === m,
        DEPLOY_MARKER,
        { timeout: LANDS_WITHIN_MS },
      )
      .then(() => true, () => false);
    const took = (Date.now() - pressedAt) / 1000;
    const { files, atOnce, seconds } = line.downloaded();
    const oneByOne = (files * delayMs) / 1000;
    const measured = `${files} files in ${seconds.toFixed(1)} s, ${atOnce} at once; one by one at least ${oneByOne.toFixed(1)} s`;
    if (files < changed) throw new Error(`only ${files} of ${changed} changed files were downloaded, so nothing was slowed`);
    if (oneByOne <= OLD_PAGE_LIMIT_S) throw new Error(`one by one this is ${oneByOne} s, which any page waited out`);
    record('one press lands on the new build', landed, `${took.toFixed(1)} s after the press`);
    if (!drops) record('the banner never says it did not finish', saidFailed === 0, `${saidFailed} time(s)`);
    record('the page reloads exactly once', navigations === 1, `${navigations} reload(s)`);
    if (drops) {
      const lag = clearedAt === null || line.resumedAt() === null ? null : clearedAt - line.resumedAt();
      record('the banner says it did not finish, until the download carries on', saidFailed > 0 && lag !== null && lag < CLEARS_WITHIN_MS, `said ${saidFailed} time(s), gone ${lag} ms after the first file asked for again`);
    }
    if (drops) record('what was stored before the drop is kept', files < changed * 1.5, `${files} requests for ${changed} files`);
    else if (insideTheOldLimit) record(`the download is over inside ${OLD_PAGE_LIMIT_S} s`, seconds < OLD_PAGE_LIMIT_S, measured);
    else record(`the download outlasts ${OLD_PAGE_LIMIT_S} s, so the page had to wait for it`, seconds > OLD_PAGE_LIMIT_S, measured);
  } catch (error) {
    record('the check ran to completion', false, error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
    line.stop();
    await browser.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}

if (!existsSync(join(DIST, 'sw.js'))) {
  console.error('\n  dist/sw.js is missing — run `npm run build` first.\n');
  process.exit(1);
}
assertDistServesItsWasmClient(resolve(DIST, '..'));
await leg('ordinary line', 120, { insideTheOldLimit: true, drops: false });
if (PAGE_DIST === DIST) await leg('slow line', 600, { insideTheOldLimit: false, drops: false });
if (PAGE_DIST === DIST) await leg('a line that drops', 120, { insideTheOldLimit: false, drops: true });

const width = Math.max(...results.map((r) => r.name.length));
console.log('\n  PWA update on a slow line (production bundle)\n');
for (const r of results) console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`\n  ${failed.length} check(s) failed.\n`);
  process.exit(1);
}
console.log('\n  All checks passed.\n');
