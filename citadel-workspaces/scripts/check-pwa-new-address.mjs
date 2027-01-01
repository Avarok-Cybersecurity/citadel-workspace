/**
 * Verifies that a browser which still keeps an older build opens an address that only the newer one
 * has: a terminal's `/s#<request>` link, the week /s was added, said "404" and nothing else.
 *
 * The older build is visited and cached by a real service worker, the newer one deployed over it, and
 * the address opened in a new tab, in Chromium and WebKit:
 * - the page never says 404 and shows no error, says what it waits for, and lands on the sign-in page, hash kept;
 * - an address neither build has is a 404, after at most one reload;
 * - a build the site names but does not serve is reloaded for once, not for ever;
 * - with the site gone, it is a 404 that says it could not check;
 * - a worker that came while the site still answered with the old page does not keep that page;
 * - `/s%23<request>`, as some terminals write the link, opens the sign-in page too.
 * Negative control: a build whose not-found page waits for a deploy notice fails the first leg.
 */
import { cp, rm, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { chromium, webkit } from 'playwright';
import { freePort } from './lib/free-port.mjs';
import { serveStatic } from './lib/static-dist-server.mjs';
import { assertDistServesItsWasmClient } from './lib/dist-wasm-client.mjs';
import { idleOldWorkers } from './lib/pwa-idle-worker.mjs';
import { writeOlderBuild } from './lib/pwa-old-build.mjs';
import { fillDeployment } from './lib/pwa-slow-deploy.mjs';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const NEW_ROUTE = '/s';
const REQUEST = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA.build-box';
const STEP_TIMEOUT_MS = 90_000;
/** Each file of the newer build takes this long, so the page is seen waiting for it. */
const FILE_DELAY_MS = 20;
/** Longer than any reload the page would still make by itself. */
const SETTLED_MS = 3_000;
/** A page that reloads for ever does it every 3-4 s. */
const LOOP_WATCH_MS = 15_000;
/** The app-wide error boundary's heading (AppErrorBoundary.tsx). */
const CRASHED = 'Something went wrong';
/** The agent on this machine is nobody's business here. */
const AGENT = /(127\.0\.0\.1|localhost):12345|local\.avarok\.net/;

const results = [];

/** A new tab at `path`, whose every heading and load is recorded from its first frame. */
async function open(context, engineName, origin, path) {
  const page = await context.newPage();
  const headings = [];
  let caught = false;
  let loads = 0;
  page.on('domcontentloaded', () => { loads += 1; });
  page.on('console', (message) => { caught ||= message.text().includes('[AppErrorBoundary]'); });
  await page.exposeBinding('__sawHeading', (_source, text) => { if (headings.at(-1) !== text) headings.push(text); });
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const text = document.querySelector('h1')?.textContent;
      if (text) void window.__sawHeading(text);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  if (engineName === 'chromium') await idleOldWorkers(context, page);
  await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
  return { page, headings, loads: () => loads, caught: () => caught };
}

/** Which build each part of the browser holds: a page that stays on the older one says here why. */
const held = (page) => page.evaluate(async () => {
  const entryOf = (html) => /\/assets\/index-[^"']+\.js/.exec(html)?.[0] ?? 'no entry';
  const registration = await navigator.serviceWorker.getRegistration();
  const workers = ['installing', 'waiting', 'active'].map((slot) => `${slot} ${registration?.[slot]?.state ?? 'none'}`);
  const shells = [];
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) if (new URL(request.url).pathname === '/') shells.push(entryOf(await (await cache.match(request)).text()));
  }
  const site = await (await fetch('/version.json', { cache: 'no-store' })).json();
  return `page ${entryOf(document.documentElement.outerHTML)}; site ${site.entry}; kept ${shells.join(', ') || 'no shell'}; workers: ${workers.join(', ')}`;
}).catch((error) => `could not be read: ${String(error).split('\n')[0]}`);

const settlesOn = (page, name) => page.getByRole('heading', { level: 1, name }).waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).then(() => true, () => false);

/** Asks for the newer worker and waits until it is installed or discarded; true if it stands waiting. */
const workerInstalls = (page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  await registration.update();
  const worker = registration.installing;
  if (worker !== null) await new Promise((done) => { worker.addEventListener('statechange', () => { if (worker.state !== 'installing') done(); }); });
  return registration.waiting !== null;
});

/** `halfWay`: the newer worker is found while the site still answers with the older page, as a deploy on its way out does. */
async function leg(engineName, engine, halfWay) {
  const record = (name, ok, detail = '') => results.push({ name: `[${engineName}${halfWay ? ', half-way deploy' : ''}] ${name}`, ok, detail });
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const root = await mkdtemp(join(tmpdir(), 'pwa-new-address-'));
  await writeOlderBuild(DIST, root, NEW_ROUTE);
  await fillDeployment(root);
  let deployed = false;
  const server = await serveStatic(root, port, origin, () => (deployed ? new Promise((ok) => setTimeout(ok, FILE_DELAY_MS)) : Promise.resolve()));
  const browser = await engine.launch();
  try {
    const context = await browser.newContext();
    await context.route(AGENT, (route) => route.abort());
    await context.routeWebSocket(AGENT, (ws) => ws.close());

    const first = await context.newPage();
    await first.goto(origin, { waitUntil: 'domcontentloaded' });
    await first.evaluate(() => navigator.serviceWorker.ready);
    await first.reload({ waitUntil: 'domcontentloaded' });
    await first.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: STEP_TIMEOUT_MS });
    await first.close();

    const unknown = await open(context, engineName, origin, `${NEW_ROUTE}#${REQUEST}`);
    const honest = await settlesOn(unknown.page, '404');
    record('before the deploy, the older build has no such page and says so', honest && unknown.loads() === 1, `${unknown.loads()} load(s)`);
    if (halfWay) {
      await cp(DIST, root, { recursive: true, filter: (file) => file !== join(DIST, 'index.html') });
      record('the newer worker does not install with the older page', !await workerInstalls(unknown.page));
    }
    await unknown.page.close();

    await cp(DIST, root, { recursive: true });
    await fillDeployment(root);
    deployed = true;

    const link = await open(context, engineName, origin, `${NEW_ROUTE}#${REQUEST}`);
    const landed = await settlesOn(link.page, 'Sign in with Citadel');
    record('after it, the address opens its page', landed, landed ? link.headings.join(' > ') : `${link.headings.join(' > ')}; ${await held(link.page)}`);
    record('it never says 404 on the way', !link.headings.includes('404'));
    record('no error is shown on the way', !link.headings.includes(CRASHED), link.caught() ? 'one was caught, and covered unless this failed' : 'none was caught');
    record('it says what it waits for', link.headings.includes('Looking for this page') && link.headings.includes('Loading a newer version'));
    record('the request in the hash is kept', new URL(link.page.url()).hash === `#${REQUEST}`, link.page.url());
    await link.page.waitForTimeout(SETTLED_MS);
    record('one reload, and no more', link.loads() === 2, `${link.loads()} loads`);
    await link.page.close();
    if (halfWay) return;

    const nowhere = await open(context, engineName, origin, '/nowhere');
    record('an address no build has is a 404', await settlesOn(nowhere.page, '404'));
    await nowhere.page.waitForTimeout(SETTLED_MS);
    record('and does not reload', nowhere.loads() === 1, `${nowhere.loads()} load(s)`);
    await nowhere.page.close();

    const encoded = await open(context, engineName, origin, `${NEW_ROUTE}%23${REQUEST}`);
    const opened = await settlesOn(encoded.page, 'Sign in with Citadel');
    record('a link whose hash was encoded opens the sign-in page', opened && new URL(encoded.page.url()).hash === `#${REQUEST}`, encoded.page.url());
    await encoded.page.close();

    // A deploy half way round the edge: the site names a build it does not serve, so no reload can reach it.
    const manifest = JSON.parse(await readFile(join(root, 'version.json'), 'utf8'));
    await writeFile(join(root, 'version.json'), JSON.stringify({ ...manifest, entry: '/assets/index-notthere.js' }));
    for (const path of ['/', '/nowhere']) {
      const ahead = await open(context, engineName, origin, path);
      await ahead.page.waitForTimeout(LOOP_WATCH_MS);
      record(`a build the site names but does not serve is not reloaded for over and over, at ${path}`, ahead.loads() <= 2, `${ahead.loads()} load(s)`);
      if (path !== '/') record('and its address is not called a 404', await settlesOn(ahead.page, 'A newer version is out') && !ahead.headings.includes('404'), ahead.headings.join(' > '));
      await ahead.page.close();
    }

    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
    const offline = await open(context, engineName, origin, '/nowhere-either');
    const said = await offline.page.locator('[data-testid="not-found-detail"][data-route="unknown"]').waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).then(() => true, () => false);
    record('with the site gone, it is a 404 that says it could not check', said && await settlesOn(offline.page, '404'));
  } catch (error) {
    record('the check ran to completion', false, error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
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
for (const halfWay of [false, true]) await Promise.all([leg('chromium', chromium, halfWay), leg('webkit', webkit, halfWay)]);

const width = Math.max(...results.map((r) => r.name.length));
console.log('\n  An address only the newer build has (production bundle)\n');
for (const r of results) console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`\n  ${failed.length} check(s) failed.\n`);
  process.exit(1);
}
console.log('\n  All checks passed.\n');
