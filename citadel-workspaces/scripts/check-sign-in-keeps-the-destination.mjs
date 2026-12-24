/**
 * A signed-out visitor sent away from a signed-in page keeps where they were going, in Chromium
 * and WebKit, at 390px and 1280px, against the production bundle with no agent of either kind
 * (scripts/lib/signed-out-world.mjs). Needs no stack: the sign-in round trip itself is
 * integration-tests' sign-in-returns-to-the-page.spec.ts.
 *
 * For each of the six pages behind the workspace loader (app-routes.tsx), with a query:
 *   1. the visitor is sent away (to the agent page, the server picker or sign-in), and
 *   2. the tab holds exactly that page and query as its pending destination
 *      (src/lib/destinations/pending-destination.ts), surviving a reload.
 * And `?continue=`: a destination is kept and its key taken out of the address; a foreign or
 * protocol-relative one keeps nothing and is still taken out.
 *
 * Before the loader kept it, every case of (2) failed: the visitor left and nothing was held.
 * Screenshots of where the visitor was sent go to test-results/sign-in-keeps-the-destination/.
 */
import { chromium, webkit } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { SIGNED_OUT_ORIGIN, settle, signedOutContext } from './lib/signed-out-world.mjs';

const APP_ROOT = process.cwd();
const PORT = await freePort();
const SHOTS = join(APP_ROOT, 'test-results', 'sign-in-keeps-the-destination');
const KEY = 'citadel.pending-destination';
const ENGINES = [['chromium', chromium], ['webkit', webkit]];
const DEVICES = [
  { label: '390', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { label: '1280', viewport: { width: 1280, height: 800 } },
];
const PAGES = ['/workspace?nodeId=workspace-root', '/messages?probe=1', '/directory?probe=2', '/groups/g-1?probe=3', '/settings?probe=4', '/settings/privacy?probe=5'];

const CONCURRENCY = 4;

/** Runs `tasks` (functions returning promises), at most `limit` at once. */
async function inBatches(limit, tasks) {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length > 0) await queue.shift()();
  }));
}

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`http://localhost:${PORT}/`)).ok) return true; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** The kept path, or null: the stored record is `<kept at ms>\n<path>`. */
async function kept(page) {
  const raw = await page.evaluate((key) => sessionStorage.getItem(key), KEY);
  return raw === null ? null : raw.slice(raw.indexOf('\n') + 1);
}

async function sentAway(browser, engine, device, asked) {
  const name = `${engine} ${device.label} ${asked}`;
  const context = await signedOutContext(browser, PORT, device, { inPageAgent: false });
  try {
    const page = await context.newPage();
    const path = asked.split('?')[0];
    await page.goto(`${SIGNED_OUT_ORIGIN}${asked}`, { waitUntil: 'commit' });
    // Polled, not waitForURL: the app's own navigations abort the load waitForURL would watch.
    const deadline = Date.now() + 90_000;
    while (new URL(page.url()).pathname === path) {
      if (Date.now() > deadline) throw new Error(`still on ${path} after 90 s`);
      await page.waitForTimeout(250);
    }
    await settle(page);
    const slug = asked.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    await page.screenshot({ path: join(SHOTS, `${engine}-${device.label}-${slug}.png`) });
    const held = await kept(page);
    record(`${name}: sent to ${new URL(page.url()).pathname} holding the destination`, held === asked, `held ${JSON.stringify(held)}`);
    await page.reload({ waitUntil: 'commit' });
    await page.waitForLoadState('domcontentloaded');
    const afterReload = await kept(page);
    record(`${name}: still held after a reload`, afterReload === asked, `held ${JSON.stringify(afterReload)}`);
  } catch (error) {
    record(`${name}: reached`, false, error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
    await context.close();
  }
}

async function returnParam(browser, engine, device, value, expected) {
  const name = `${engine} ${device.label} ?continue=${value}`;
  const context = await signedOutContext(browser, PORT, device, { inPageAgent: false });
  try {
    const page = await context.newPage();
    await page.goto(`${SIGNED_OUT_ORIGIN}/?continue=${encodeURIComponent(value)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('return'), null, { timeout: 30_000 });
    const held = await kept(page);
    record(`${name}: ${expected === null ? 'keeps nothing' : 'is kept'}, and leaves the address`, held === expected, `held ${JSON.stringify(held)}`);
  } catch (error) {
    record(`${name}: reached`, false, error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
    await context.close();
  }
}

async function main() {
  if (!existsSync(join(APP_ROOT, 'dist', 'index.html'))) {
    console.error('\n  dist/ is missing: run `npm run build` first.\n');
    process.exit(1);
  }
  mkdirSync(SHOTS, { recursive: true });
  const preview = spawnPreview(APP_ROOT, PORT);
  try {
    if (!(await waitForServer())) throw new Error('vite preview did not start');
    for (const [engine, browserType] of ENGINES) {
      const browser = await browserType.launch();
      try {
        // Each case in a context of its own, a few at a time: a case waits out the loader's claim
        // retries (about a minute) and shares nothing with the others, and more at once starves
        // WebKit on a CI runner.
        await inBatches(CONCURRENCY, DEVICES.flatMap((device) => [
          ...PAGES.map((asked) => () => sentAway(browser, engine, device, asked)),
          () => returnParam(browser, engine, device, '/messages?probe=6', '/messages?probe=6'),
          ...['//evil.example/workspace', 'https://evil.example/workspace', '/connect'].map((foreign) => () => returnParam(browser, engine, device, foreign, null)),
        ]));
      } finally {
        await browser.close();
      }
    }
  } finally {
    preview.kill();
  }
  results.sort((a, b) => a.name.localeCompare(b.name));
  for (const r of results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok ? '' : ` -- ${r.detail}`}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n  ${results.length - failed.length}/${results.length} passed; screenshots in ${SHOTS}`);
  if (failed.length > 0) process.exit(1);
}

await main();
