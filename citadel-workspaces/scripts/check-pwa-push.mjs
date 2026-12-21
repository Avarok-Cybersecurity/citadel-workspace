/**
 * Web Push end to end in a real browser, against the production bundle (`vite preview` of dist/):
 * the generated service worker with public/push-sw.js and the wake seal imported into it, and the
 * page's wake (src/lib/push/page-wake.ts, bound in main.tsx).
 *
 * Chromium, where a push can be delivered (CDP `ServiceWorker.deliverPushMessage`, what the push
 * service's delivery becomes inside the browser):
 *   1. The worker makes this device's ML-KEM-768 wake key and hands the page its public half.
 *   2. A notice sealed to that key, sent as the tenant sends it, shows ONE generic notification
 *      carrying the opened notice; a second replaces it rather than stacking. How long the first
 *      took, and whether the worker was running when it was delivered, are printed.
 *   3. A push that is not sealed to this device (plain text, sealed to another key, a bare notice)
 *      shows the same generic notification under the same tag: one, carrying no notice and none
 *      of the push's text. Showing nothing would break `userVisibleOnly`, for which WebKit revokes
 *      the subscription.
 *   4. Clicking it hands the open app the wake, and the app runs its wake port: the port's module
 *      is loaded on the first wake only, so its request is the proof the wake reached it.
 *   5. Opened from a notification with no window open (`/?wake=push&notice=…`), the app wakes the
 *      same way and takes the wake keys out of the address.
 * WebKit, where Playwright delivers no push: the same worker activates there, makes the wake key
 * (wasm, IndexedDB and a non-extractable WebCrypto key in WebKit's worker) and hands over the
 * same key after a reload.
 *
 * The click: no automation API clicks an OS notification, and CDP has no notificationclick. The
 * script dispatches a `NotificationEvent('notificationclick')` for the shown notification inside
 * the worker. A synthetic event may not `waitUntil` (it throws InvalidStateError) and may not open
 * or focus a window, so step 4 holds the posting half of the click and step 5 the opening half.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { activates, closeNotifications, notifications, sealedPayload, tenantSeal, until, waitForServer, wakeKeyOf, workerState } from './lib/push-world.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const APP = `${ORIGIN}/?onboarding=0`;
const WAKE_MODULE = /\/assets\/session-wake-port-[^/]+\.js$/;
/** Notice { Fetch { up_to: 7 } } and { up_to: 9 } in the multipath crate's wire encoding; the first is base64url "AYGCAIEH". */
const FETCH_7 = Uint8Array.of(0x01, 0x81, 0x82, 0x00, 0x81, 0x07);
const FETCH_9 = Uint8Array.of(0x01, 0x81, 0x82, 0x00, 0x81, 0x09);
const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

/** Each version's running status as CDP reports it, with when, so a slow first push can be read. */
function workerTimeline(cdp) {
  const events = [];
  const t0 = Date.now();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const v of versions) events.push({ ms: Date.now() - t0, version: v.versionId, running: v.runningStatus, status: v.status });
  });
  return { at: () => Date.now() - t0, running: () => events.at(-1)?.running ?? 'unknown', events };
}

async function chromiumLeg(seal) {
  // The full browser's new headless mode: the headless shell refuses notification permission
  // whatever the context grants, so showNotification would fail there and nowhere else.
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const context = await browser.newContext();
    await context.grantPermissions(['notifications'], { origin: ORIGIN });
    const page = await context.newPage();
    const wakeLoads = [];
    context.on('request', (request) => { if (WAKE_MODULE.test(new URL(request.url()).pathname)) wakeLoads.push(request.url()); });

    const cdp = await context.newCDPSession(page);
    const registrations = new Map();
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: rs }) => { for (const r of rs) if (!r.isDeleted) registrations.set(r.scopeURL, r.registrationId); });
    const timeline = workerTimeline(cdp);
    await cdp.send('ServiceWorker.enable');

    await page.goto(APP, { waitUntil: 'load' });
    const active = await activates(page);
    record('[chromium] the app\'s service worker activates', active);
    if (!active) return;
    const registrationId = await until(() => registrations.get(`${ORIGIN}/`));
    record('[chromium] CDP sees its registration', Boolean(registrationId));
    if (!registrationId) return;
    const wakeKey = await wakeKeyOf(page);
    record('[chromium] the worker hands the page its wake key\'s public half', wakeKey.length === 1184, `${wakeKey.length} bytes`);

    const push = (data) => cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId, data });
    const deliveredAt = timeline.at();
    const runningAtDelivery = timeline.running();
    await push(sealedPayload(seal, wakeKey, FETCH_7));
    // Generous. A stopped worker is started for the push and shows it in about 0.2 s even at a load
    // average of 40 (measured, 2026-12-04); the push is held, not dropped, while the worker starts.
    const shown = await until(async () => ((await notifications(page)).length > 0 ? notifications(page) : null), 45_000);
    const latency = timeline.at() - deliveredAt;
    const first = shown?.[0];
    record('[chromium] a sealed wake shows the generic notification', first?.title === 'Citadel Workspaces' && first?.body === 'Something new is waiting' && first?.tag === 'citadel-wake',
      `${JSON.stringify(shown)}; shown ${latency} ms after delivery, the worker ${runningAtDelivery} at delivery`);
    record('[chromium] it carries the opened notice for the page', first?.data?.notice === 'AYGCAIEH', String(first?.data?.notice));
    await push(sealedPayload(seal, wakeKey, FETCH_9));
    const replaced = await until(async () => (await notifications(page))[0]?.data?.notice === 'AYGCAIEJ');
    const afterTwo = await notifications(page);
    record('[chromium] a second wake replaces it: one notification, not two', replaced === true && afterTwo.length === 1, `${afterTwo.length} shown`);

    await closeNotifications(page);
    const stranger = seal.keypair(crypto.getRandomValues(new Uint8Array(seal.KEYGEN_RANDOM_LEN)));
    const strays = ['From Mallory: the launch codes', sealedPayload(seal, stranger.publicKey, FETCH_7), Buffer.from(FETCH_7).toString('base64url')];
    for (const stray of strays) await push(stray);
    await until(async () => (await notifications(page)).length > 0);
    // Settled: each of the three either replaced the one under the tag or stacked beside it.
    await page.waitForTimeout(3_000);
    const unsealed = await notifications(page);
    const [generic] = unsealed;
    record('[chromium] a push not sealed to this device shows one generic notification: text, another key, a bare notice',
      unsealed.length === 1 && generic.title === 'Citadel Workspaces' && generic.body === 'Something new is waiting' && generic.tag === 'citadel-wake',
      JSON.stringify(unsealed));
    record('[chromium] it carries no notice and none of the push\'s text', generic?.data?.notice === null && !strays.some((stray) => JSON.stringify(unsealed).includes(stray)),
      JSON.stringify(generic?.data));

    // The click below must find the sealed wake, not the generic one left from step 3.
    await closeNotifications(page);
    await push(sealedPayload(seal, wakeKey, FETCH_7));
    await until(async () => (await notifications(page))[0]?.data?.notice === 'AYGCAIEH');
    const worker = context.serviceWorkers().find((w) => w.url().startsWith(ORIGIN));
    record('[chromium] the worker is reachable for the click', Boolean(worker));
    if (!worker) return;
    const before = wakeLoads.length;
    await worker.evaluate(async () => {
      const [notification] = await self.registration.getNotifications();
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
    });
    const woke = await until(() => wakeLoads.length > before);
    record('[chromium] clicking it wakes the open app, which runs its wake port', woke, `${wakeLoads.length - before} load(s) of the wake port`);
    record('[chromium] the click closes the notification', (await until(async () => (await notifications(page)).length === 0)) === true);

    const opened = await context.newPage();
    await opened.goto(`${ORIGIN}/?onboarding=0&wake=push&notice=AYGCAIEH`, { waitUntil: 'load' });
    const cleaned = await until(async () => !(await opened.evaluate(() => location.search)).includes('wake='));
    record('[chromium] opened from a notification, the app takes the wake out of the address', cleaned === true, await opened.evaluate(() => location.href));
    const fresh = await until(() => wakeLoads.length > before + 1);
    record('[chromium] and runs its wake port', fresh === true);
  } finally {
    await browser.close();
  }
}

async function webkitLeg() {
  const browser = await webkit.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    // What the page did, said with a failed reload: twice on Linux CI the reload came back "Frame
    // load interrupted", and the page's text and the worker's state were gone with it.
    const t0 = Date.now();
    const trail = [];
    const note = (line) => trail.push(`${Date.now() - t0} ms ${line}`);
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) note(`navigated ${frame.url()}`); });
    page.on('console', (message) => note(`console.${message.type()} ${message.text().slice(0, 200)}`));
    page.on('requestfailed', (request) => note(`failed ${request.url()} ${request.failure()?.errorText}`));
    await page.goto(APP, { waitUntil: 'load' });
    const active = await activates(page);
    record('[webkit] the app\'s service worker activates with the push handlers imported', active);
    if (!active) return;
    const key = await wakeKeyOf(page);
    record('[webkit] the worker makes the wake key and hands the page its public half', key.length === 1184, `${key.length} bytes`);
    note(`worker before the reload: ${JSON.stringify(await workerState(page))}`);
    const failed = await page.reload({ waitUntil: 'load' }).then(() => null, (error) => error);
    record('[webkit] the page reloads', failed === null,
      failed === null ? '' : `${String(failed.message).split('\n')[0]}\n    ${trail.join('\n    ')}`);
    if (failed !== null) return;
    const again = await wakeKeyOf(page);
    record('[webkit] the wake key is kept: the same one after a reload', Buffer.from(again).equals(Buffer.from(key)));
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!existsSync(resolve(APP_ROOT, 'dist'))) throw new Error('dist/ not found: run `npm run build` first');
  const preview = spawnPreview(APP_ROOT, PORT);
  try {
    await waitForServer(ORIGIN);
    const seal = await tenantSeal(APP_ROOT);
    await chromiumLeg(seal);
    await webkitLeg();
  } finally {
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
