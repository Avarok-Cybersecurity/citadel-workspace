/**
 * Verifies that ONE press of Reload on an out-of-date tab lands on the new build, even when the
 * new service worker is still installing at the moment of the press.
 *
 * Reported from an installed iPhone app: "This tab is out of date" took several presses. The
 * press only handed control to a worker already in `waiting`; with the new worker still
 * precaching (slow on cellular) it plain-reloaded, the OLD worker served the OLD build, and the
 * banner came straight back. check-pwa-update.mjs cannot see this: it waits for the install to
 * finish before it presses anything.
 *
 * Here the deploy is noticed the way a tab notices one (`/version.json` names a new entry), and
 * the new worker's precache of the shell is held by the server until after the press, so the
 * press happens mid-install. Asserted on what the user gets: no reload while it installs, then
 * exactly one, onto the new shell, with no banner after it and the unsent draft carried across.
 * In Chromium and in WebKit, the iPhone's engine, and in two kinds of tab: one its worker controls,
 * and one on its first visit, whose worker is installed but controls only the NEXT load. That load
 * is the reload itself, so a plain one lands on the old build there too.
 *
 * Someone is signed in (in another tab, lib/pwa-signed-in.mjs) throughout: with nobody signed in the
 * app takes the update without a banner (src/lib/pwa/silent-update.ts), and there is no press to
 * test. check-pwa-update.mjs covers that path.
 */
import { cp, readFile, writeFile, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { freePort } from './lib/free-port.mjs';
import { serveStatic } from './lib/static-dist-server.mjs';
import { assertDistServesItsWasmClient } from './lib/dist-wasm-client.mjs';
import { DEPLOY_MARKER, deployNewBuild, readDeployMarker } from './lib/pwa-deploy.mjs';
import { signInAnotherTab } from './lib/pwa-signed-in.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(__dirname, '..', 'dist');
/** How long the install is held after the press: long enough that a plain reload would show. */
const HELD_AFTER_PRESS_MS = 4_000;
/** Each wait on the browser. The app's own install wait (SW_INSTALL_MS) is longer, but the hold is released well inside this. */
const STEP_TIMEOUT_MS = 30_000;

/** Where the app keeps unsent drafts across a reload it starts itself (lib/chat/draft-handoff.ts). */
const DRAFT_HANDOFF_KEY = 'citadel:draft-handoff';
const DRAFT = JSON.stringify([['a-conversation', 'half a message']]);

const results = [];

/** Holds the new worker's precache fetch of the shell (not a navigation) until released. */
function shellHold(origin) {
  let release = () => undefined;
  let held = null;
  return {
    start: () => { held = new Promise((ok) => { release = ok; }); },
    release: () => release(),
    delay: async (req) => {
      const path = new URL(req.url, origin).pathname;
      const isShell = path === '/' || path === '/index.html';
      if (held && isShell && req.headers['sec-fetch-dest'] !== 'document') await held;
    },
  };
}

async function leg(engineName, engine, { firstVisit }) {
  const record = (name, ok, detail = '') => results.push({ name: `[${engineName}, ${firstVisit ? 'first visit' : 'controlled'}] ${name}`, ok, detail });
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const root = await mkdtemp(join(tmpdir(), 'pwa-update-installing-'));
  await cp(DIST, root, { recursive: true });
  const hold = shellHold(origin);
  const server = await serveStatic(root, port, origin, hold.delay);
  const browser = await engine.launch();
  const page = await (await browser.newContext()).newPage();

  let crashed = null;
  try {
    // What each load was handed, read before the app takes it and deletes it.
    // An unsent message is put there once, before the first load: the app takes it into the store
    // the composers type into, which is the only place it is while the update installs.
    await page.addInitScript(([key, draft]) => {
      if (sessionStorage.getItem('draft-seeded') === null) {
        sessionStorage.setItem('draft-seeded', 'yes');
        sessionStorage.setItem(key, draft);
      }
      window.__handedOff = sessionStorage.getItem(key);
    }, [DRAFT_HANDOFF_KEY, DRAFT]);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    if (!firstVisit) {
      await page.evaluate(([key, draft]) => sessionStorage.setItem(key, draft), [DRAFT_HANDOFF_KEY, DRAFT]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: STEP_TIMEOUT_MS });
    } else if (await page.evaluate(() => navigator.serviceWorker.controller !== null)) {
      throw new Error('the worker already controls a first visit, so this leg would repeat the other');
    }
    await signInAnotherTab(page, STEP_TIMEOUT_MS);

    const versionPath = join(root, 'version.json');
    const deployed = await readFile(versionPath, 'utf8');
    hold.start();
    await deployNewBuild(root);
    await writeFile(versionPath, JSON.stringify({ ...JSON.parse(deployed), entry: '/assets/index-deployed.js' }));
    // The tab's own re-check, as when it comes back online or into view (watch-deployed-version.ts).
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    // copy-under-test: the banner the owner saw (DeployBanner.tsx). A tab that has seen the deploy is
    // stale, whether or not a worker controls it (it opens no connection until it reloads), and the
    // banner says so throughout: it used to turn into "Update available" for the same build.
    const outOfDate = page.getByText(/This tab is out of date/i);
    const shown = await outOfDate.waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).then(() => true, () => false);
    record('the tab says it is out of date', shown);
    if (!shown) throw new Error('no out-of-date banner');

    const installing = await page
      .waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.installing), null, { timeout: STEP_TIMEOUT_MS })
      .then(() => true, () => false);
    record('the new worker is still installing at the press', installing);
    if (!installing) throw new Error('the new worker was not installing, so this would test nothing');

    const only = await page.evaluate((key) => sessionStorage.getItem(key), DRAFT_HANDOFF_KEY);
    if (only !== null) throw new Error('the app did not take the draft, so nothing here would show it surviving');

    let navigations = 0;
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations += 1; });
    const button = page.getByTestId('deploy-reload');
    await button.click();

    // The press grows the banner into its progress (DeployBanner.tsx), which takes no second press.
    const open = await page.locator('[data-testid="deploy-banner"][data-open]').waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS })
      .then(async () => (await page.getByTestId('deploy-reload').count()) === 0, () => false);
    record('the banner grows into its progress, with no second Reload to press', open);

    // Real bytes from the installing worker (public/precache-progress-sw.js): the shell it still
    // fetches is the download, measured against what this device lacks.
    const size = page.getByTestId('deploy-progress-size');
    const counted = await size.waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).then(async () => / of /.test(await size.innerText()), () => false);
    record('the banner counts the download in the worker’s bytes', counted, counted ? await size.innerText() : '');

    await page.waitForTimeout(HELD_AFTER_PRESS_MS);
    record('no reload under the old worker while the new one installs', navigations === 0, `${navigations} reload(s)`);

    // The deployed build is now the one the reload will run; then let the install finish.
    await writeFile(versionPath, deployed);
    // The reloaded page's own deploy check: the banner is judged after it, not before it could appear.
    const rechecked = page
      .waitForResponse((r) => new URL(r.url()).pathname === '/version.json', { timeout: STEP_TIMEOUT_MS })
      .then(() => true, () => false); // settled here: a rejection awaited later would crash the run
    hold.release();

    const landed = await page
      .waitForFunction(
        (m) => (document.querySelector('meta[name="x-deploy-marker"]')?.getAttribute('content') ?? '').includes(m),
        DEPLOY_MARKER,
        { timeout: STEP_TIMEOUT_MS },
      )
      .then(() => true, () => false);
    record('one press lands on the new build', landed, landed ? '' : `shell marker: "${await readDeployMarker(page).catch(() => '?')}"`);
    record('the page reloaded exactly once', navigations === 1, `${navigations} reload(s)`);

    const carried = await page.evaluate(() => window.__handedOff);
    record('the unsent draft is carried across', carried === DRAFT, carried === DRAFT ? '' : `${carried}`);

    const checked = await rechecked;
    await page.waitForTimeout(1_000); // the response, parsed and acted on
    const back = await page.getByTestId('deploy-banner').isVisible();
    record('the banner does not come back', checked && !back, checked ? '' : 'the reloaded page never re-checked the deploy');
  } catch (error) {
    crashed = error instanceof Error ? error.message.split('\n')[0] : String(error);
  } finally {
    hold.release();
    await browser.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
  if (crashed) record('the check ran to completion', false, crashed);
}

if (!existsSync(join(DIST, 'sw.js'))) {
  console.error('\n  dist/sw.js is missing — run `npm run build` first.\n');
  process.exit(1);
}
assertDistServesItsWasmClient(resolve(DIST, '..'));
for (const firstVisit of [false, true]) {
  await leg('chromium', chromium, { firstVisit });
  await leg('webkit', webkit, { firstVisit });
}

const width = Math.max(...results.map((r) => r.name.length));
console.log('\n  PWA update while installing (production bundle)\n');
for (const r of results) console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`\n  ${failed.length} check(s) failed.\n`);
  process.exit(1);
}
console.log('\n  All checks passed.\n');
