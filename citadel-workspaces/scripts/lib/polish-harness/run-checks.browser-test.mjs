/**
 * A check's result must not depend on the checks that ran before it: the sweep's shards follow measured
 * times, so any new check changes every check's neighbours. On one shared page, an init script left by
 * aLiteDialogOpensInPlace put every later check in its shard on Lite motion (queue run 52017272575).
 * Real Chromium, over a bare page: the state a check can leave lives in the browser, not in our code.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

process.env.POLISH_ENGINES ??= 'chromium';
const { runMatrix } = await import('./run-checks.mjs');

const FILES = { '/sw.js': ['text/javascript', ''], '/data': ['text/plain', 'served'] };
async function serve() {
  const server = createServer((request, response) => {
    const [type, body] = FILES[request.url] ?? ['text/html', '<!doctype html><title>bare</title>'];
    response.writeHead(200, { 'content-type': type }).end(body);
  });
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((closed) => server.close(closed)) };
}

const state = async (page) => ({
  viewport: page.viewportSize(),
  pages: page.context().pages().length,
  ...await page.evaluate(async () => ({
    root: document.documentElement.className,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    online: navigator.onLine,
    local: { ...localStorage },
    session: { ...sessionStorage },
    cookie: document.cookie,
    databases: (await indexedDB.databases()).length,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    data: await fetch('/data').then((r) => r.text()),
    shared: await fetch('/shared').then((r) => r.status),
  })),
});

/** One thing a check can leave behind, each on its own, so that a kind that leaks is named. */
const LEFTOVERS = {
  anInitScript: ({ page }) => page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('lite-motion'))),
  aViewport: ({ page }) => page.setViewportSize({ width: 768, height: 1024 }),
  aMediaPreference: ({ page }) => page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' }),
  aPageRoute: ({ page }) => page.route('**/data', (route) => route.fulfill({ body: 'faked' })),
  aContextRoute: ({ page }) => page.context().route('**/shared', (route) => route.fulfill({ status: 503 })),
  aSecondPage: ({ page }) => page.context().newPage(),
  storage: ({ page }) => page.evaluate(() => { localStorage.setItem('k', '1'); sessionStorage.setItem('k', '1'); document.cookie = 'k=1'; }),
  aDatabase: ({ page }) => page.evaluate(() => new Promise((done, failed) => { const r = indexedDB.open('left'); r.onsuccess = () => { r.result.close(); done(); }; r.onerror = failed; })),
  aServiceWorker: ({ page }) => page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => {})),
  theNetworkCut: ({ page }) => page.context().setOffline(true),
};

/** One run: a look at a clean page after each leftover. theNetworkCut is last, since a leak of it stops every later look. */
const looks = {};
const look = (name) => async ({ page, url }) => { await page.goto(url('bare')); looks[name] = await state(page); };
const checks = { first: look('first') };
for (const [left, leave] of Object.entries(LEFTOVERS)) {
  checks[`leaves ${left}`] = async (args) => { await args.page.goto(args.url('bare')); await leave(args); };
  checks[`after ${left}`] = look(left);
}
const status = await runMatrix(checks, {
  viewports: [{ width: 1280, height: 800 }], motions: [{ name: 'reduced', reducedMotion: 'reduce', tier: 'full' }], serve,
});

test('every leftover was left', () => assert.equal(status, 0));
for (const left of Object.keys(LEFTOVERS)) {
  test(`${left} left by one check is gone for the next`, () => assert.deepEqual(looks[left], looks.first));
}
