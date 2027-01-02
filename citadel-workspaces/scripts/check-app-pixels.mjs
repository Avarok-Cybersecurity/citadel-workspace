/**
 * What an app that draws its own pixels may do, in real browsers on the shipped runtime
 * (lib/app-zone-harness) with the SDK's own fixtures (apps/sdk-fixtures; fixtures.json says what
 * each must report):
 *
 * - `pixels`: a picture in device pixels covers the canvas exactly, at 1x and at 2x; one square put
 *   on its own changes only itself; after the zone changes width, or the screen its density, the
 *   app is told the new size and the picture covers the canvas again.
 * - `pixels-hostile`: every ask for memory, rows or places it must not have, or for too many, is
 *   refused by name, and only the allowed square is painted.
 * - `redirects`: the app is handed each redirect and is refused a private address, an unnamed host
 *   and an endless loop. (The addresses themselves are the agent's: kernel/apps/net tests.)
 * - `public-web`: the same app allowed any public web site is handed the page on the unnamed host,
 *   still not the private address; an agent too old for it says so.
 * - `roomy`: an app gets the 256 MiB it declared on a computer and half of that on a phone.
 *
 * Nothing but the harness's own server is reachable: any other request, WebSockets included, is
 * refused and fails the run.
 */
import * as playwright from 'playwright';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';
import { pixel } from './lib/screen-pixel.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, 'lib', 'app-zone-harness');
const FIXTURES = JSON.parse(readFileSync(resolve(HERE, '../../apps/sdk-fixtures/fixtures.json'), 'utf8')).fixtures;
const ENGINES = (process.env.POLISH_ENGINES ?? 'chromium,webkit').split(',');
const VIEWPORTS = [
  { name: 'desktop 1x', viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 },
  { name: 'phone 2x', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
];
const [RED, GREEN, BLUE, WHITE, BLACK] = [[255, 0, 0], [0, 160, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0]];

let failures = 0;
function check(ok, what) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}
const same = (got, want) => got.every((v, i) => Math.abs(v - want[i]) <= 12);

async function open(browser, origin, v, mode) {
  const context = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: v.deviceScaleFactor });
  const page = await context.newPage();
  const wrong = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(blob|data):/.test(url) || url.startsWith(`${origin}/`)) return route.continue();
    wrong.push(url);
    return route.abort();
  });
  await page.routeWebSocket(/.*/, (ws) => { wrong.push(ws.url()); void ws.close(); });
  page.on('pageerror', (e) => wrong.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); });
  await page.goto(`${origin}/?mode=${mode}`);
  await page.locator('[data-testid="app-zone-host"][data-app-state="running"]').waitFor({ timeout: 30_000 });
  return { page, done: async (label) => { check(wrong.length === 0, `${label}: no error and nothing else asked for${wrong.length ? ` (${wrong.join(' | ')})` : ''}`); await context.close(); } };
}

/** What the fixture reported so far, the last answer of each probe, once it has reported all of `probes`. */
async function report(page, probes) {
  const read = () => page.evaluate(() => Object.fromEntries(window.__zone.log.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])));
  await page.waitForFunction((want) => want.every((p) => window.__zone.log.some((l) => l.startsWith(`${p}=`))), probes, { timeout: 20_000 }).catch(() => undefined);
  return read();
}

async function reportsAsStated(page, label, want) {
  const got = await report(page, Object.keys(want));
  for (const [probe, answer] of Object.entries(want)) check(got[probe] === answer, `${label}: ${probe} is ${answer}${got[probe] === answer ? '' : ` (${got[probe]})`}`);
}

async function colours(page, label, dpr, points) {
  const c = await page.getByTestId('app-zone-canvas').boundingBox();
  for (const [where, x, y, want] of points(c.width, c.height)) {
    const got = await pixel(page, c.x + x, c.y + y, dpr);
    check(same(got, want), `${label}: ${where} is rgb ${want.join(', ')}${same(got, want) ? '' : ` (${got.join(', ')})`}`);
  }
}
/** The four quarters to within two CSS px of every edge, and the square of 20 device px at (20, 20) with red around it. */
const picture = (dpr) => (w, h) => [
  ['the top left corner', 1, 1, RED], ['left of the middle', w / 2 - 3, 2, RED], ['right of the middle', w / 2 + 3, 2, GREEN], ['the top right corner', w - 2, 2, GREEN],
  ['the lower left corner', 2, h - 2, BLUE], ['above the middle', w - 2, h / 2 - 3, GREEN], ['under the middle', w - 2, h / 2 + 3, WHITE],
  ['the square', 30 / dpr, 30 / dpr, BLACK], ['just left of the square', 20 / dpr - 1, 30 / dpr, RED], ['just right of it', 40 / dpr + 1, 30 / dpr, RED],
];

/** The app's last reported size is the canvas's bitmap at the page's density, and it painted it. */
async function covers(page, label, look = true) {
  const want = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="app-zone-host"]').getBoundingClientRect();
    const dpr = window.devicePixelRatio;
    return { dpr, size: `${Math.round(Math.round(host.width) * dpr)}x${Math.round(240 * dpr)}@${dpr}` };
  });
  await page.waitForFunction((size) => {
    const log = window.__zone.log;
    return log.lastIndexOf('square=ok') > log.lastIndexOf(`size=${size}`) && log.includes(`size=${size}`);
  }, want.size, { timeout: 10_000 }).catch(() => undefined);
  const got = await report(page, ['size', 'square']);
  check(got.has_pixels === 'true' && got.size === want.size && got.whole === 'ok' && got.square === 'ok', `${label}: the app was told ${want.size} and its pixels were taken (${got.size}, ${got.whole}, ${got.square})`);
  if (!look) return;
  await page.waitForTimeout(200);
  await colours(page, label, want.dpr, picture(want.dpr));
}

async function pixels(browser, origin, v, engine) {
  const label = `${engine} ${v.name}, pixels`;
  const { page, done } = await open(browser, origin, v, 'pixels');
  await covers(page, label);
  check(await page.getByTestId('app-zone-host').getAttribute('data-app-drawn') === 'true', `${label}: the page knows that it has drawn`);
  await page.setViewportSize({ width: Math.round(v.viewport.width * 0.8), height: v.viewport.height });
  await covers(page, `${label}, made narrower`);
  if (engine === 'chromium') {
    // Only Chromium's driver can change the density under an open page, as another screen or a zoom does; its
    // screenshots keep the old one, so the picture itself is not read there.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: v.viewport.width, height: v.viewport.height, deviceScaleFactor: v.deviceScaleFactor + 1, mobile: false });
    await covers(page, `${label}, on a denser screen`, false);
  }
  await done(label);
}

async function hostile(browser, origin, v, engine) {
  const label = `${engine} ${v.name}, hostile pixels`;
  const { page, done } = await open(browser, origin, v, 'pixels-hostile');
  await reportsAsStated(page, label, { ...FIXTURES['pixels-hostile'].run.report, too_much: 'limit:pixels_area' });
  const side = 10 / v.deviceScaleFactor;
  await colours(page, label, v.deviceScaleFactor, () => [['the allowed square', side / 2, side / 2, GREEN]]);
  // Of the bitmap itself: what nobody painted is transparent, whatever the page shows behind it.
  const painted = await page.getByTestId('app-zone-canvas').evaluate((el) => {
    const c = new OffscreenCanvas(el.width, el.height).getContext('2d');
    c.drawImage(el, 0, 0);
    const { data } = c.getImageData(0, 0, el.width, el.height);
    let n = 0;
    for (let at = 3; at < data.length; at += 4) if (data[at] !== 0) n++;
    return n;
  });
  check(painted === 100, `${label}: the 10 by 10 square is all that was painted (${painted} pixels)`);
  await done(label);
}

async function reports(browser, origin, v, engine, mode, want) {
  const label = `${engine} ${v.name}, ${mode}`;
  const { page, done } = await open(browser, origin, v, mode);
  await reportsAsStated(page, label, want);
  await done(label);
}

const harness = await serveHarness(ROOT);
try {
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      for (const v of VIEWPORTS) {
        await pixels(browser, harness.origin, v, engine);
        await hostile(browser, harness.origin, v, engine);
      }
      const walked = FIXTURES.redirects.run.report;
      await reports(browser, harness.origin, VIEWPORTS[0], engine, 'redirects', walked);
      // Any public web site: the page on the host it did not name opens (one request fewer is left for
      // the loop), and the private address still does not. Above, the same walks without the grant.
      const anySite = { ...walked, to_unlisted: '200 after 1', loop: 'limit:rate after 14' };
      await reports(browser, harness.origin, VIEWPORTS[0], engine, 'public-web', anySite);
      const older = Object.fromEntries(Object.keys(walked).map((walk) => [walk, 'unavailable:public_web after 0']));
      await reports(browser, harness.origin, VIEWPORTS[0], engine, 'public-web-older-agent', older);
      await reports(browser, harness.origin, VIEWPORTS[0], engine, 'roomy', FIXTURES.roomy.run.report);
      await reports(browser, harness.origin, VIEWPORTS[1], engine, 'roomy-phone', FIXTURES.roomy.extra_runs[0].report);
    } finally {
      await browser.close();
    }
  }
} finally {
  await harness.close();
}
if (failures > 0) {
  console.error(`\n${failures} app pixel check(s) failed.`);
  process.exit(1);
}
console.log('\nAll app pixel checks passed.');
