/**
 * Verifies the promise the app makes when it says "A new version of Citadel is
 * ready" — that an ALREADY-INSTALLED app notices a deployment and offers the
 * user the reload, rather than serving yesterday's bundle forever.
 *
 * This is the upgrade half of the PWA lifecycle, and the half that fails
 * silently. An installed service worker keeps serving its cached bundle by
 * design; if the update path is broken, nothing errors, no user complains, and
 * the app simply stops changing. The unit test beside PwaUpdatePrompt mocks
 * `virtual:pwa-register/react`, so it proves the component reacts to
 * `needRefresh` — it cannot prove anything ever SETS it.
 *
 * A deployment is simulated the way a real one presents itself to a browser:
 * the bytes of sw.js change. That is the only signal the update algorithm uses,
 * so reproducing it is faithful rather than approximate. dist/ is copied first
 * and the copy is mutated, so the artefact the other checks share is untouched.
 *
 * Served from a plain static server rather than `vite preview`, because this
 * needs to rewrite a file mid-session and preview owns its own directory.
 *
 * Two legs, because the app answers a deploy two ways (src/lib/pwa/silent-update.ts):
 * - signed in (here: in another tab, lib/pwa-signed-in.mjs): the banner, its Reload, and the new
 *   build live after the press;
 * - nobody signed in: no banner at all, and the new build live anyway. A page that shows neither
 *   is the failure both legs exist to catch -- the update found and then never delivered.
 */
import { cp, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { freePort } from './lib/free-port.mjs';
import { serveStatic, NO_DELAY } from './lib/static-dist-server.mjs';
import { assertDistServesItsWasmClient } from './lib/dist-wasm-client.mjs';
import { DEPLOY_MARKER, deployNewBuild, readDeployMarker } from './lib/pwa-deploy.mjs';
import { countDeployBanners, signInAnotherTab } from './lib/pwa-signed-in.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(__dirname, '..');
const DIST = resolve(APP_ROOT, 'dist');
/** Each wait on the browser. */
const STEP_TIMEOUT_MS = 30_000;

const results = [];

/** The new shell is what the page shows: the deploy marker is in it. */
function newShellLive(page) {
  return page
    .waitForFunction(
      (m) => (document.querySelector('meta[name="x-deploy-marker"]')?.getAttribute('content') ?? '').includes(m),
      DEPLOY_MARKER,
      { timeout: STEP_TIMEOUT_MS },
    )
    .then(() => true, () => false);
}

async function leg({ signedIn }) {
  const record = (name, ok, detail = '') => results.push({ name: `[${signedIn ? 'signed in' : 'signed out'}] ${name}`, ok, detail });
  const PORT = await freePort(); // chosen per run: concurrent runs cannot collide (lib/free-port.mjs)
  const ORIGIN = `http://localhost:${PORT}`;
  const root = await mkdtemp(join(tmpdir(), 'pwa-update-'));
  await cp(DIST, root, { recursive: true });
  const server = await serveStatic(root, PORT, ORIGIN, NO_DELAY);
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  const bannersShown = await countDeployBanners(page);

  // A throw part-way used to lose every result gathered before it: the run died
  // with a Playwright stack trace and printed no table, so a genuine failure
  // recorded earlier was invisible. A check that reports nothing when it breaks
  // has failures indistinguishable from its own infrastructure.
  let crashed = null;
  try {
    await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' });

    // `ready` resolves on an ACTIVE worker, but with registerType 'prompt' the
    // first worker does not claim the page that installed it (workbox leaves
    // clientsClaim off), so a reload is what puts the page under its control —
    // which is also the honest sequence: a returning visit, not the install.
    //
    // Raced against a timeout because `ready` never settles when no worker
    // registers at all; awaiting it bare turns a failure into a hang.
    const active = await page.evaluate(
      () =>
        Promise.race([
          navigator.serviceWorker.ready.then(() => true),
          new Promise((ok) => setTimeout(() => ok(false), 30_000)),
        ]),
    );
    record('the app installs a service worker', active);
    if (!active) throw new Error('no service worker registered');

    await page.reload({ waitUntil: 'domcontentloaded' });
    const controlled = await page
      .waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    record('a returning visit is served by that worker', controlled);
    if (!controlled) throw new Error('no controlling service worker after reload');

    if (signedIn) await signInAnotherTab(page, STEP_TIMEOUT_MS);
    await deployNewBuild(root);

    const found = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return false;
      await reg.update();
      // installed + an existing controller IS the waiting-update state.
      return new Promise((ok) => {
        const done = () => ok(Boolean(reg.waiting || reg.installing));
        if (reg.waiting) return ok(true);
        reg.addEventListener('updatefound', () => {
          const sw = reg.installing;
          if (!sw) return done();
          sw.addEventListener('statechange', () => {
            if (sw.state === 'installed') ok(true);
          });
        });
        setTimeout(done, 20_000);
      });
    }).catch((error) => {
      // Signed out, the update may be taken before this resolves: the page reloads under it.
      if (!signedIn && /context was destroyed|navigat/i.test(String(error))) return true;
      throw error;
    });
    record('a new deployment is detected', found);

    if (!signedIn) {
      // Nobody to ask: the update is taken by itself, and the banner never shows.
      const live = await newShellLive(page);
      const why = bannersShown() > 0 ? 'it waited on the banner, as if someone were signed in' : 'neither the banner nor the silent update: the deploy was never delivered';
      record('the new version goes live without being asked', live, live ? '' : why);
      record('no banner is shown', bannersShown() === 0, `${bannersShown()} banner(s)`);
      return;
    }

    // The user-visible half. A detected update nobody is told about is the same
    // as no update at all.
    // copy-under-test: the sentence IS what this check verifies reaches the
    // user. Addressing it by testid would test that a container exists while
    // saying nothing about whether it says anything.
    const prompt = page.getByText(/Update available\W+reload to continue/i);
    const shown = await prompt
      .waitFor({ state: 'visible', timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    record('the user is offered the update', shown);

    // copy-under-test: the deploy banner's button (DeployBanner.tsx). The label
    // is part of the offer being verified -- "the offer carries a Reload
    // action" is a claim about what the user is shown.
    const reload = page.getByRole('button', { name: /^reload$/i });
    const actionable = shown && (await reload.count()) > 0;
    record('the offer carries a Reload action', actionable);

    // The step that actually delivers the code, and the only one the user cares
    // about. Everything above proves they were TOLD. A Reload whose handler
    // no-ops, or whose updateServiceWorker call throws, leaves the new worker
    // parked forever while every check above stays green.
    //
    // Asserted on the served CONTENT rather than on reg.waiting/installing:
    // those are null both during install and after promotion, so a predicate
    // over them passes vacuously - verified, with a no-op Reload handler.
    let activated = false;
    if (actionable) {
      // Signed in, nothing may take the update before the press: that would be the silent path
      // reloading a signed-in page, and it would make the assertion below pass without the press.
      if ((await readDeployMarker(page)).includes(DEPLOY_MARKER)) {
        throw new Error('the page already showed the new version before the update was taken');
      }
      await reload.first().click();
      activated = await newShellLive(page);
    }
    record(
      'taking the offer activates the new version',
      activated,
      activated ? '' : 'the new shell never became live - the prompt is cosmetic',
    );
  } catch (error) {
    crashed = error instanceof Error ? error.message.split('\n')[0] : String(error);
  } finally {
    await browser.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }

  if (crashed) {
    record('the check ran to completion', false, crashed);
  }
}

async function main() {
  if (!existsSync(join(DIST, 'sw.js'))) {
    console.error('\n  dist/sw.js is missing — run `npm run build` first.\n');
    process.exit(1);
  }
  assertDistServesItsWasmClient(APP_ROOT);
  await leg({ signedIn: true });
  await leg({ signedIn: false });

  const width = Math.max(...results.map((r) => r.name.length));
  console.log('\n  PWA update (production bundle)\n');
  for (const r of results) {
    console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.error(`\n  ${failed.length} PWA update check(s) failed.\n`);
    process.exit(1);
  }
  console.log('\n  All PWA update checks passed.\n');
}

await main();
