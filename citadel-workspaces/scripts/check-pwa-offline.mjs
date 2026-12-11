/**
 * Verifies the promise the app makes when it says "Citadel has been installed
 * and will now load without a connection".
 *
 * That claim can only be tested by actually running the thing: a service worker
 * has to register, activate and serve a navigation from cache. Static checks of
 * dist/ cannot reach it — check-pwa-installable.mjs owns those, including the
 * manifest and icons, and this deliberately does not repeat them. The split is
 * by cost: that one needs no browser and runs everywhere, this one needs a real
 * Chromium and runs where one is installed.
 *
 * Runs against `vite preview`, never the dev server: vite-plugin-pwa disables
 * the worker in development (devOptions.enabled: false) because one
 * intercepting requests makes HMR confusing to reason about. The dev server is
 * therefore the one place this can never be tested, which is why the PWA sits
 * outside the normal Playwright suite.
 *
 * Reuses the prebuilt dist/ that check-lighthouse.mjs also expects, so CI builds
 * once and every production-bundle check verifies the same artefact.
 */
import { keptInCache, previewServer } from './lib/pwa-offline-world.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { freePort } from './lib/free-port.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(__dirname, '..');
const DIST = resolve(APP_ROOT, 'dist');
const PORT = await freePort(); // chosen per run: concurrent runs cannot collide (lib/free-port.mjs)
const ORIGIN = `http://localhost:${PORT}`;
// These checks drive the production bundle, where first-run onboarding is ON
// (isOnboardingEnabled in src/lib/debug-config.ts). They exercise the
// registration wizard but are not testing onboarding, so they opt out with the
// explicit off-switch -- the same one a production Playwright run uses for its
// fixture accounts. Without it the intent dialog intercepts the click on
// create-account and #serverAddress never appears, which is exactly how
// check:mobile failed when onboarding landed.
const APP = `${ORIGIN}/?onboarding=0`;

// The in-page agent's binary (src/lib/mobile-onboarding/agent-wasm-cache.ts): 14.7 MB, kept on
// first use rather than precached. With no agent on /ws, a computer starts it (transport-choice.ts),
// so this run is also the proof that an offline start takes it from the cache.
const AGENT_WASM = /\/assets\/citadel_internal_service_wasm_agent_bg-[A-Za-z0-9_-]+\.wasm$/;
const AGENT_WASM_CACHE = 'in-page-agent-wasm';

function fail(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

const results = [];
function record(label, ok, detail) {
  results.push({ label, ok, detail });
}

async function main() {
  if (!existsSync(DIST)) {
    fail('dist/ not found — run `npm run build` first.');
  }
  // Without it the preview answers this address with index.html, the page's client never starts, and
  // the checks below would report an in-page agent that was never asked to run.
  const client = resolve(DIST, 'wasm/citadel_internal_service_wasm_client_bg.wasm');
  if (!existsSync(client) || readFileSync(client).subarray(0, 4).toString('latin1') !== '\0asm') {
    fail("dist/ holds no WASM client (wasm/citadel_internal_service_wasm_client_bg.wasm), so the page cannot start any agent.\n" +
      '  From the repository root: scripts/place-committed-wasm-glue.sh citadel-workspaces/public/wasm\n  Then build again: npm run build');
  }

  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (error) {
    fail(
      'playwright is required.\n' +
        `  (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const server = previewServer(APP_ROOT, PORT, 30_000);

  let browser;
  try {
    await server.start();

    const sw = readFileSync(resolve(DIST, 'sw.js'), 'utf8');
    record('the install does not precache the in-page agent binary', !/citadel_internal_service_wasm_agent_bg-[A-Za-z0-9_-]+\.wasm/.test(sw));

    browser = await chromium.launch();
    const context = await browser.newContext();
    const first = await context.newPage();
    const agentFailures = [];
    context.on('console', (m) => { if (/in-page agent failed to start/.test(m.text())) agentFailures.push(m.text().slice(0, 200)); });
    const agentBinaries = [];
    context.on('response', (r) => { if (AGENT_WASM.test(new URL(r.url()).pathname)) agentBinaries.push(r); });

    await first.goto(APP, { waitUntil: 'load' });

    // Raced against a timeout, because `navigator.serviceWorker.ready` NEVER
    // SETTLES when no worker registers — it does not reject, so awaiting it
    // bare hangs forever. A gate that hangs is worse than one that fails: CI
    // sits until its job timeout with no diagnosis. Found by deleting sw.js to
    // check this script fails when it should, which it did not — it hung.
    const activated = await first.evaluate(async () => {
      const ready = navigator.serviceWorker.ready.then((registration) =>
        Boolean(registration.active));
      const timeout = new Promise((r) => setTimeout(() => r(false), 20_000));
      return Promise.race([ready, timeout]);
    }).catch(() => false);
    record('service worker reaches activated', activated,
      activated ? undefined : 'no worker activated within 20s');

    if (!activated) {
      // Everything below tests what the worker does, so there is nothing left
      // to learn — and reporting ten offline failures for one missing worker
      // buries the actual cause.
      report();
      return;
    }

    // The precache finishes asynchronously after activation. Going offline
    // before it completes tests a half-populated cache and fails for a reason
    // that has nothing to do with the app.
    await first.waitForTimeout(1_000);

    // The first start keeps the binary; offline, the next start can only come from there.
    // Polled from Node (lib/pwa-offline-world.mjs): an async predicate never waited. Until the
    // first start has kept the binary, going offline cuts that start off mid-fetch.
    const kept = await keptInCache(first, AGENT_WASM_CACHE, AGENT_WASM, 60_000);
    record('the first start keeps the in-page agent binary', kept);
    agentBinaries.length = 0;
    agentFailures.length = 0;
    // Chromium's HTTP cache would also answer offline, which a phone evicts at will. Empty it, so
    // the only copy left to start from is the one this app kept.
    const cdp = await context.newCDPSession(first);
    await cdp.send('Network.clearBrowserCache');

    let told = false;
    // The page's view of the network, and the network itself: setOffline does not reach the
    // service worker's own fetches, so with the server up a cache miss was still served.
    await context.setOffline(true);
    await server.stop();
    // Opened again, not reloaded: a chunk the first page was still fetching fails as the network
    // goes, the app reloads itself for it (main.tsx, vite:preloadError), and a reload asked for in
    // the same moment is aborted.
    await first.close();
    const page = await context.newPage();
    let refused = '';
    const offlineResponse = await page.goto(APP, { waitUntil: 'domcontentloaded' })
      .catch((error) => { refused = error.message.split('\n')[0]; return null; });

    record('the app still loads with no connection', offlineResponse !== null,
      offlineResponse ? `served ${offlineResponse.status()} from cache` : `navigation failed: ${refused}`);

    if (offlineResponse) {
      // A 200 from the cache is not the same as a working app: the shell has to
      // actually mount. #root staying empty is what a broken precache looks
      // like from the user's side.
      // "Not an empty page" was the whole assertion, and it was satisfied by
      // the root error boundary -- a div under #root. While every production
      // load rendered "Something went wrong", this said ok.
      const mounted = await page
        .waitForFunction(() => {
          const root = document.getElementById('root');
          if (!root || root.children.length === 0) return false;
          if (document.querySelector('[data-testid="app-crashed"]')) return false;
          return Boolean(
            document.querySelector('[data-testid="sign-in-button"]') ||
              document.querySelector('[data-testid="create-account-button"]') ||
              document.querySelector('[data-testid="app-shell"]'),
          );
        }, { timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      record('the offline app renders the app, not an empty page or a crash', mounted);

      const served = await firstAgentBinary(agentBinaries, 20_000);
      record('offline, with the HTTP cache emptied, the in-page agent binary is still served', served.ok, served.detail);
      await page.waitForTimeout(8_000);
      const failedModal = await page.getByTestId('connection-retry-modal').isVisible();
      record('offline, the in-page agent starts again', agentFailures.length === 0 && !failedModal,
        agentFailures[0] ?? (failedModal ? 'the connection-failed dialog opened' : undefined));

      // A shell that renders but says nothing leaves the user to guess why
      // half the app is inert. The banner is the only thing that explains it,
      // and its unit test proves it renders when told it is offline — not that
      // anything ever tells it.
      told = await page
        .getByText(/You[’']re offline/i)
        .waitFor({ state: 'visible', timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      record('the user is told they are offline', told);
    }

    await server.start();
    await context.setOffline(false);

    // The promise the banner makes is that this state ends when the connection
    // does. A banner that never clears is its own bug, and a stuck "offline" is
    // worse than none — it contradicts an app that is visibly working again.
    // Only meaningful if the notice was ever there. A banner that never
    // appeared is trivially hidden, so this reported ok for the entire time
    // the check above was failing -- an assertion that could not fail sitting
    // directly beneath the one that did.
    const cleared = told
      ? await page
          .getByText(/You[’']re offline/i)
          .waitFor({ state: 'hidden', timeout: 20_000 })
          .then(() => true)
          .catch(() => false)
      : false;
    record('and the notice clears when the connection returns', cleared,
      told ? undefined : 'the notice never appeared, so clearing proves nothing');

    report();
  } finally {
    await browser?.close();
    server.kill();
  }
}

/** The first in-page agent binary response, waited for, as ok-or-why. */
async function firstAgentBinary(responses, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && responses.length === 0) await new Promise((r) => setTimeout(r, 250));
  const r = responses[0];
  if (!r) return { ok: false, detail: 'never requested' };
  return { ok: r.status() === 200, detail: `${r.status()}` };
}

function report() {
  const width = Math.max(...results.map((r) => r.label.length));
  console.log(`\n  PWA offline — ${ORIGIN} (production bundle)\n`);
  for (const { label, ok, detail } of results) {
    const status = ok ? 'ok  ' : 'FAIL';
    console.log(`  ${label.padEnd(width)}  ${status}${detail ? `  ${detail}` : ''}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    console.error(`\n  ${failed.length} PWA offline check(s) failed.\n`);
    process.exit(1);
  }
  console.log('\n  All PWA offline checks passed.\n');
}

await main();
