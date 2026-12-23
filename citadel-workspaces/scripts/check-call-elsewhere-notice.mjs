#!/usr/bin/env node
/**
 * What a window shows when a call's media is in another window of its session
 * (src/components/call/CallElsewhereNotice.tsx), on its harness (lib/call-elsewhere-harness),
 * dark and light, at 1280 and 390 wide. Held to:
 *   - a held call shows the notice, with its sentence and "Move it here" in full; a call that
 *     is not held, or was taken, shows none;
 *   - the tap asks for the move exactly once, and the button cannot be tapped twice;
 *   - the window a call was taken from is told so in a notice that is not an error;
 *   - no sideways scroll at 320/360/375/390, no text cut off, and on a phone the button is at
 *     least 44 high.
 * `--shots <dir>` also writes a screenshot of each state at 1280 and 390.
 *
 * No agent and no backend. Loopback and the agent's hostname are refused all the same, so a run
 * on a developer's machine can never reach an agent that happens to be running there.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'call-elsewhere-harness');
const NOTICE = '[data-testid="call-elsewhere-notice"]';
const BUTTON = '[data-testid="call-move-here"]';
const SENTENCE = 'This call is open in another window.';
const MOVED = 'This call moved to another Citadel window.';
const STATES = { none: 0, held: 1, taken: 0, moved: 0 };
const MODES = ['dark', 'light'];
const SHOT_WIDTHS = [{ name: '1280', viewport: { width: 1280, height: 420 }, scale: 1 }, { name: '390', viewport: { width: 390, height: 420 }, scale: 2 }];
const PHONE_WIDTHS = [320, 360, 375, 390];
const MIN_PHONE_BUTTON = 44;
const AGENT_ADDRESSES = /^(wss?|https?):\/\/(127\.0\.0\.1|localhost|local\.avarok\.net):12345\b/;

const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt === -1 ? null : process.argv[shotsAt + 1];
if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });

const failures = [];
let checks = 0;
const check = (ok, what) => { checks += 1; if (!ok) failures.push(what); };

/** In the page: the notices, how far anything reaches past the viewport, and text its own box cuts. */
function measure([notice, button]) {
  const width = document.documentElement.clientWidth;
  const rows = [...document.querySelectorAll(notice)];
  const boxes = [...document.querySelectorAll(`${notice}, ${notice} *, [data-sonner-toast]`)].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0);
  const cut = [...document.querySelectorAll(`${notice} p, ${notice} button, [data-sonner-toast] [data-title]`)]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    .map((el) => (el.textContent ?? '').slice(0, 40));
  const tap = document.querySelector(button);
  const toastEl = document.querySelector('[data-sonner-toast]');
  return {
    rows: rows.length,
    text: rows[0]?.textContent ?? '',
    overflow: Math.max(document.documentElement.scrollWidth - width, boxes.length === 0 ? 0 : Math.ceil(Math.max(...boxes.map((b) => b.right)) - width)),
    cut,
    buttonHeight: tap === null ? null : Math.round(tap.getBoundingClientRect().height),
    toast: toastEl?.textContent ?? '',
    toastType: toastEl?.getAttribute('data-type') ?? '',
  };
}

async function opened(browser, url, state, viewport, scale) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale, reducedMotion: 'reduce' });
  await context.route(AGENT_ADDRESSES, (route) => route.abort());
  await context.routeWebSocket(AGENT_ADDRESSES, (ws) => ws.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction((s) => document.documentElement.dataset.harnessState === s, state);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(([rows, want]) => document.querySelectorAll(rows).length === want, [NOTICE, STATES[state]], { timeout: 10_000 }).catch(() => undefined);
  if (state === 'moved') await page.waitForSelector('[data-sonner-toast]', { timeout: 10_000 }).catch(() => undefined);
  return { context, page, errors };
}

const harness = await serveHarness(ROOT);
const browser = await chromium.launch();
try {
  for (const mode of MODES) {
    for (const state of Object.keys(STATES)) {
      const url = `${harness.origin}/?state=${state}&mode=${mode}`;
      const where = `${state} (${mode})`;
      for (const shot of SHOT_WIDTHS) {
        const { context, page, errors } = await opened(browser, url, state, shot.viewport, shot.scale);
        const m = await page.evaluate(measure, [NOTICE, BUTTON]);
        check(errors.length === 0, `${where} @${shot.name}: the page threw: ${errors[0]}`);
        check(m.rows === STATES[state], `${where} @${shot.name}: ${m.rows} notice(s), not ${STATES[state]}`);
        check(m.overflow <= 0, `${where} @${shot.name}: ${m.overflow}px past the viewport`);
        check(m.cut.length === 0, `${where} @${shot.name}: text cut off: ${m.cut.join(' | ')}`);
        if (state === 'held') {
          check(m.text.includes(SENTENCE) && m.text.includes('Move it here'), `${where} @${shot.name}: the notice says "${m.text}"`);
          if (shot.name === '390') check(m.buttonHeight >= MIN_PHONE_BUTTON, `${where} @390: "Move it here" is ${m.buttonHeight}px high, under ${MIN_PHONE_BUTTON}`);
        }
        if (state === 'moved') {
          check(m.toast.includes(MOVED), `${where} @${shot.name}: the window the call left is told "${m.toast}"`);
          check(m.toastType !== 'error', `${where} @${shot.name}: a call that moved is shown as an error`);
        }
        if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `${state}-${mode}-${shot.name}.png`) });
        if (state === 'held') {
          // One tap asks once, and the button then waits for the answer.
          await page.click(BUTTON);
          await page.click(BUTTON, { force: true, timeout: 1_000 }).catch(() => undefined);
          const asked = await page.evaluate(() => document.documentElement.dataset.moveAsked ?? '0');
          check(asked === '1', `${where} @${shot.name}: the tap asked for the move ${asked} time(s), not once`);
          check(await page.isDisabled(BUTTON), `${where} @${shot.name}: "Move it here" can be tapped again while it moves`);
          if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `moving-${mode}-${shot.name}.png`) });
        }
        await context.close();
      }
      if (STATES[state] === 1) {
        const { context, page } = await opened(browser, url, state, { width: 390, height: 420 }, 1);
        for (const width of PHONE_WIDTHS) {
          await page.setViewportSize({ width, height: 420 });
          const m = await page.evaluate(measure, [NOTICE, BUTTON]);
          check(m.overflow <= 0, `${where} @${width}: ${m.overflow}px past the viewport`);
          check(m.cut.length === 0, `${where} @${width}: text cut off: ${m.cut.join(' | ')}`);
        }
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  await harness.close();
}

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL  ${f}`);
  console.error(`\n${failures.length} of ${checks} checks failed.`);
  process.exit(1);
}
console.log(`ok: ${checks} checks of the call-in-another-window notice.`);
