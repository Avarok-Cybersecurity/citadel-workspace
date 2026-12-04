/**
 * Web Push end to end in a real Chromium, against the production bundle (`vite preview` of dist/):
 * the generated service worker with public/push-sw.js imported into it, and the page's wake
 * (src/lib/push/page-wake.ts, bound in main.tsx).
 *
 *   1. A push delivered through CDP (`ServiceWorker.deliverPushMessage`, what the push service's
 *      delivery becomes inside the browser) shows ONE generic notification, whatever it carries;
 *      a second push replaces it rather than stacking.
 *   2. Clicking it hands the open app the wake, and the app runs its wake port: the port's module
 *      is loaded on the first wake only, so its request is the proof the wake reached it.
 *   3. Opened from a notification with no window open (`/?wake=push&notice=…`), the app wakes the
 *      same way and takes the wake keys out of the address.
 *
 * The click: no automation API clicks an OS notification, and CDP has no notificationclick. The
 * script dispatches a `NotificationEvent('notificationclick')` for the shown notification inside
 * the worker. A synthetic event may not `waitUntil` (it throws InvalidStateError) and may not open
 * or focus a window, so step 2 holds the posting half of the click and step 3 the opening half.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const APP = `${ORIGIN}/?onboarding=0`;
const WAKE_MODULE = /\/assets\/session-wake-port-[^/]+\.js$/;
const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

async function waitForServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(ORIGIN)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`preview did not start on ${ORIGIN}`);
}

const notifications = (page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready;
  return (await registration.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data }));
});

async function until(probe, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function main() {
  if (!existsSync(resolve(APP_ROOT, 'dist'))) throw new Error('dist/ not found: run `npm run build` first');
  const preview = spawnPreview(APP_ROOT, PORT);
  let browser = null;
  try {
    await waitForServer();
    // The full browser's new headless mode: the headless shell refuses notification permission
    // whatever the context grants, so showNotification would fail there and nowhere else.
    browser = await chromium.launch({ channel: 'chromium' });
    const context = await browser.newContext();
    await context.grantPermissions(['notifications'], { origin: ORIGIN });
    const page = await context.newPage();
    const wakeLoads = [];
    context.on('request', (request) => { if (WAKE_MODULE.test(new URL(request.url()).pathname)) wakeLoads.push(request.url()); });

    const cdp = await context.newCDPSession(page);
    const registrations = new Map();
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: rs }) => { for (const r of rs) if (!r.isDeleted) registrations.set(r.scopeURL, r.registrationId); });
    await cdp.send('ServiceWorker.enable');

    await page.goto(APP, { waitUntil: 'load' });
    const active = await page.evaluate(() => Promise.race([
      navigator.serviceWorker.ready.then((r) => Boolean(r.active)),
      new Promise((r) => setTimeout(() => r(false), 20_000)),
    ]));
    record('the app\'s service worker activates', active);
    if (!active) return;
    const registrationId = await until(() => registrations.get(`${ORIGIN}/`));
    record('CDP sees its registration', Boolean(registrationId));
    if (!registrationId) return;

    const push = (data) => cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId, data });
    await push('From Mallory: the launch codes');
    // Generous: delivery starts a stopped worker, which took over 10 s on a loaded machine.
    const shown = await until(async () => ((await notifications(page)).length > 0 ? notifications(page) : null), 45_000);
    const first = shown?.[0];
    record('a push shows the generic notification', first?.title === 'Citadel Workspaces' && first?.body === 'New message' && first?.tag === 'citadel-wake', JSON.stringify(shown));
    record('it shows nothing the push carried', shown !== null && !JSON.stringify(shown.map((n) => [n.title, n.body])).includes('Mallory'));
    record('it carries the notice for the page, opaque', typeof first?.data?.notice === 'string' && first.data.notice.length > 0);
    await push('second');
    await page.waitForTimeout(1_000);
    const afterTwo = await notifications(page);
    record('a second push replaces it: one notification, not two', afterTwo.length === 1, `${afterTwo.length} shown`);

    const worker = context.serviceWorkers().find((w) => w.url().startsWith(ORIGIN));
    record('the worker is reachable for the click', Boolean(worker));
    if (!worker) return;
    const before = wakeLoads.length;
    await worker.evaluate(async () => {
      const [notification] = await self.registration.getNotifications();
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
    });
    const woke = await until(() => wakeLoads.length > before);
    record('clicking it wakes the open app, which runs its wake port', woke, `${wakeLoads.length - before} load(s) of the wake port`);
    record('the click closes the notification', (await until(async () => (await notifications(page)).length === 0)) === true);

    const opened = await context.newPage();
    await opened.goto(`${ORIGIN}/?onboarding=0&wake=push&notice=AYGCAIEH`, { waitUntil: 'load' });
    const cleaned = await until(async () => !(await opened.evaluate(() => location.search)).includes('wake='));
    record('opened from a notification, the app takes the wake out of the address', cleaned === true, await opened.evaluate(() => location.href));
    const fresh = await until(() => wakeLoads.length > before + 1);
    record('and runs its wake port', fresh === true);
  } finally {
    if (browser !== null) await browser.close();
    preview.kill();
  }
}

try {
  await main();
} catch (error) {
  record('the check ran to completion', false, error instanceof Error ? error.stack : String(error));
}
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 && results.length > 0 ? `\nPUSH: ${results.length} checks passed` : `\nPUSH: ${failed} of ${results.length} checks failed`);
process.exit(failed === 0 && results.length > 0 ? 0 : 1);
