/**
 * Web Push end to end in a real browser, against the production bundle (`vite preview` of dist/):
 * the generated service worker with public/push-sw.js and the wake seal imported into it, and the
 * page's wake (src/lib/push/page-wake.ts, bound in main.tsx).
 *
 * Chromium, where a push can be delivered: CDP `ServiceWorker.deliverPushMessage` (what the push
 * service's delivery becomes inside the browser) for a text push, which also starts a stopped
 * worker, and, since CDP delivers text only, a dispatched `PushEvent` carrying the sealed bytes:
 *   1. The worker makes this device's ML-KEM-768 wake key and hands the page its public half, and
 *      the page hands it the server's wake key for this device (wake-anchor.ts), as registering
 *      does. The notices are real signed ones (src/lib/push/__tests__/fixtures/signed-notices.json).
 *   2. A signed mailbox catch-up sealed to that key, sent as the tenant sends it, shows ONE
 *      generic notification carrying the verified notice; a second replaces it rather than
 *      stacking. How long the first took, and whether the worker was running when it was
 *      delivered, are printed.
 *   3. A push that is not a notice signed for this device (plain text, sealed to another key, a
 *      bare notice, sealed but unsigned or forged) shows the same generic notification under the
 *      same tag: one, carrying no notice and none of the push's text. Showing nothing would break
 *      `userVisibleOnly`, for which WebKit revokes the subscription.
 *   4. Clicking it hands the open app the wake, and the app runs its wake port: the port's module
 *      is loaded on the first wake only, so its request is the proof the wake reached it.
 *   5. Opened from a notification with no window open (`/?wake=push&notice=…`), the app wakes the
 *      same way and takes the wake keys out of the address.
 *   6. A member's signed wake shows what the default display rules allow (its sender and kind,
 *      never text, public/wake-seal/wake-display.js) under its sender's tag, carrying its link;
 *      that link opened (`/?account=&server=&open=wake:`) is kept for its account.
 * WebKit, where Playwright delivers no push: the same worker activates there, makes the wake key
 * (wasm, IndexedDB and a non-extractable WebCrypto key in WebKit's worker) and hands over the
 * same key after a reload; and a wake's link, opened, is kept for its account.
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
import { activates, closeNotifications, notifications, sealedPayload, signedNotices, tenantSeal, trustFixtureServer, until, waitForServer, wakeKeyOf, workerState } from './lib/push-world.mjs';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const ORIGIN = `http://localhost:${PORT}`;
const APP = `${ORIGIN}/?onboarding=0`;
const WAKE_MODULE = /\/assets\/session-wake-port-[^/]+\.js$/;
const NOTICES = signedNotices(APP_ROOT);
const CATCH_UP = NOTICES.catchUp;
const CATCH_UP_TEXT = Buffer.from(CATCH_UP).toString('base64url');
/** What the fixture wake (a Call from alice to bob on acme.example) opens. */
const WAKE_LINK = { account: 'bob', server: 'acme.example', token: 't'.repeat(43) };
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

/**
 * The opening half of a wake's click: the app opened at `/?account=&server=&open=wake:` keeps the
 * link for that account (onboarding/keep-link-target.ts) to resolve once its session is up.
 */
async function keepsWakeLink(page) {
  const query = new URLSearchParams({ account: WAKE_LINK.account, server: WAKE_LINK.server, open: `wake:${WAKE_LINK.token}` });
  await page.goto(`${ORIGIN}/?${query}`, { waitUntil: 'load' });
  const expected = [WAKE_LINK.token, WAKE_LINK.server, WAKE_LINK.account].join('\n');
  return (await until(() => page.evaluate(() => sessionStorage.getItem('citadel.share.pending-redirect')).then((kept) => kept === expected))) === true;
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
    const trusted = await trustFixtureServer(page, NOTICES);
    record('[chromium] the worker keeps the server\'s wake key for this device', trusted?.ok === true, JSON.stringify(trusted));

    // A push service delivers bytes; CDP's push delivers text only (its UTF-8). So text goes
    // through CDP, which also starts a stopped worker as a real push does, and a sealed notice is
    // dispatched in the worker as the PushEvent a delivery becomes, its data the sealed bytes.
    const pushText = (data) => cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId, data });
    const deliveredAt = timeline.at();
    const runningAtDelivery = timeline.running();
    await pushText('From Mallory: the launch codes');
    // Generous. A stopped worker is started for the push and shows it in about 0.2 s even at a load
    // average of 40 (measured, 2026-12-04); the push is held, not dropped, while the worker starts.
    const firstShown = await until(async () => ((await notifications(page)).length > 0 ? notifications(page) : null), 45_000);
    const latency = timeline.at() - deliveredAt;
    record('[chromium] a text push shows the generic notification, and none of its text', firstShown?.length === 1 && firstShown[0].title === 'Citadel Workspaces' && firstShown[0].body === 'Something new is waiting' && !JSON.stringify(firstShown).includes('Mallory'),
      `${JSON.stringify(firstShown)}; shown ${latency} ms after delivery, the worker ${runningAtDelivery} at delivery`);
    await closeNotifications(page);
    const worker = context.serviceWorkers().find((w) => w.url().startsWith(ORIGIN));
    record('[chromium] the worker is reachable', Boolean(worker));
    if (!worker) return;
    const push = (bytes) => worker.evaluate((data) => { self.dispatchEvent(new PushEvent('push', { data: Uint8Array.from(data) })); }, Array.from(bytes));

    await push(sealedPayload(seal, wakeKey, CATCH_UP));
    const shown = await until(async () => ((await notifications(page)).length > 0 ? notifications(page) : null));
    const first = shown?.[0];
    record('[chromium] a signed catch-up shows the generic notification', first?.title === 'Citadel Workspaces' && first?.body === 'Something new is waiting' && first?.tag === 'citadel-wake', JSON.stringify(shown).slice(0, 160));
    record('[chromium] it carries the verified notice for the page', first?.data?.notice === CATCH_UP_TEXT, String(first?.data?.notice).slice(0, 24));
    await push(sealedPayload(seal, wakeKey, CATCH_UP));
    await page.waitForTimeout(3_000);
    const afterTwo = await notifications(page);
    record('[chromium] a second catch-up replaces it: one notification, not two', afterTwo.length === 1, `${afterTwo.length} shown`);

    await closeNotifications(page);
    const stranger = seal.keypair(crypto.getRandomValues(new Uint8Array(seal.KEYGEN_RANDOM_LEN)));
    const strays = [
      sealedPayload(seal, stranger.publicKey, CATCH_UP), CATCH_UP,
      sealedPayload(seal, wakeKey, NOTICES.unsigned), sealedPayload(seal, wakeKey, NOTICES.forged),
    ];
    for (const stray of strays) await push(stray);
    await until(async () => (await notifications(page)).length > 0);
    // Settled: each either replaced the one under the tag or stacked beside it.
    await page.waitForTimeout(3_000);
    const unsealed = await notifications(page);
    const [generic] = unsealed;
    record('[chromium] a push that is not a notice signed for this device shows one generic notification: another key, a bare notice, unsigned, forged',
      unsealed.length === 1 && generic.title === 'Citadel Workspaces' && generic.body === 'Something new is waiting' && generic.tag === 'citadel-wake',
      JSON.stringify(unsealed));
    record('[chromium] it carries no notice', generic?.data?.notice === null, JSON.stringify(generic?.data));

    // The click below must find the catch-up, not the generic one left from step 3.
    await closeNotifications(page);
    await push(sealedPayload(seal, wakeKey, CATCH_UP));
    await until(async () => (await notifications(page))[0]?.data?.notice === CATCH_UP_TEXT);
    const before = wakeLoads.length;
    await worker.evaluate(async () => {
      const [notification] = await self.registration.getNotifications();
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
    });
    const woke = await until(() => wakeLoads.length > before);
    record('[chromium] clicking it wakes the open app, which runs its wake port', woke, `${wakeLoads.length - before} load(s) of the wake port`);
    record('[chromium] the click closes the notification', (await until(async () => (await notifications(page)).length === 0)) === true);

    const opened = await context.newPage();
    await opened.goto(`${ORIGIN}/?onboarding=0&wake=push&notice=${CATCH_UP_TEXT}`, { waitUntil: 'load' });
    const cleaned = await until(async () => !(await opened.evaluate(() => location.search)).includes('wake='));
    record('[chromium] opened from a notification, the app takes the wake out of the address', cleaned === true, await opened.evaluate(() => location.href));
    const fresh = await until(() => wakeLoads.length > before + 1);
    record('[chromium] and runs its wake port', fresh === true);

    // T9: a member's wake shows what the default rules allow, and its link opens at its account.
    await closeNotifications(page);
    await push(sealedPayload(seal, wakeKey, NOTICES.wake));
    const [called] = (await until(async () => ((await notifications(page)).length > 0 ? notifications(page) : null))) ?? [];
    record("[chromium] a member's signed wake names its sender and kind, under the sender's tag",
      called?.title === 'Alice Liddell' && called?.body === 'Is calling you' && called?.tag === 'citadel-wake:alice', JSON.stringify(called).slice(0, 200));
    record('[chromium] it carries its wake link to open', JSON.stringify(called?.data?.open) === JSON.stringify(WAKE_LINK), JSON.stringify(called?.data?.open));
    record('[chromium] its link, opened, is kept for its account', await keepsWakeLink(await context.newPage()));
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
    record("[webkit] a wake's link, opened, is kept for its account", await keepsWakeLink(page));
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
