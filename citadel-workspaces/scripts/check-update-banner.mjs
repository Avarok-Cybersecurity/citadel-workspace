#!/usr/bin/env node
/**
 * The one update row (src/components/update) on its harness (lib/update-banner-harness): every
 * state it has, dark and light, at 1280 and 390 wide. Held to:
 *   - exactly one row for every state but `none`, and none for `none` (the owner's screens of
 *     2026-12-20 had three stacked);
 *   - no sideways scroll at 320/360/375/390, nothing reaching past the viewport;
 *   - no tap target under 24x24, and on a phone no button under 44 high;
 *   - the words in full: nothing in the row cut off by its own box.
 * `--shots <dir>` also writes a screenshot of each state at 1280 and 390.
 *
 * No agent and no backend: the harness mounts the row over its stores. Loopback and the agent's
 * hostname are refused all the same, so a run on a developer's machine can never reach an agent
 * that happens to be running there.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'update-banner-harness');
const STATES = ['none', 'page-offer', 'both-offer', 'agent-offer', 'agent-download', 'running-page', 'running-agent', 'running-agent-only',
  'failed-page', 'failed-agent', 'done', 'incompatible-reload', 'incompatible-wait', 'incompatible-download'];
const MODES = ['dark', 'light'];
const SHOT_WIDTHS = [{ name: '1280', viewport: { width: 1280, height: 600 }, scale: 1 }, { name: '390', viewport: { width: 390, height: 600 }, scale: 2 }];
const PHONE_WIDTHS = [320, 360, 375, 390];
const MIN_TARGET = 24;
const MIN_PHONE_BUTTON = 44;
/** How long a lazily loaded row may take to appear on a built, locally served page. */
const ROW_TIMEOUT_MS = 10_000;
const ROWS = '[data-testid="deploy-banner"], [data-testid="update-incompatible"], [data-testid="update-agent-download"]';
/** Never reached: the harness has no agent, and a developer's own must not be touched. */
const AGENT_ADDRESSES = /^(wss?|https?):\/\/(127\.0\.0\.1|localhost|local\.avarok\.net):12345\b/;

const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt === -1 ? null : process.argv[shotsAt + 1];
if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });

const failures = [];
let checks = 0;
const check = (ok, what) => { checks += 1; if (!ok) failures.push(what); };

/** In the page: the rows, how far anything reaches past the viewport, small targets, and cut-off text. */
function measure([rows, minTarget]) {
  const root = document.documentElement;
  const width = root.clientWidth;
  const boxes = [...document.querySelectorAll('#root *')].map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && (box.right > width + 0.5 || box.left < -0.5));
  const targets = [...document.querySelectorAll('#root button, #root a')].map((el) => {
    const box = el.getBoundingClientRect();
    return { label: (el.textContent ?? '').trim().slice(0, 24), tag: el.tagName, width: Math.round(box.width), height: Math.round(box.height) };
  }).filter((t) => t.width > 0 && t.height > 0);
  // Text cut by its own box: a line that does not fit a clipped or truncated element.
  const cut = [...document.querySelectorAll(`${rows.split(',').map((r) => `${r.trim()} :is(span, b, strong, p, li)`).join(', ')}`)]
    .filter((el) => !el.classList.contains('sr-only') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible')
    .map((el) => (el.textContent ?? '').trim().slice(0, 40));
  const row = document.querySelector(rows);
  return {
    rows: document.querySelectorAll(rows).length,
    overflow: Math.max(root.scrollWidth - width, boxes.length === 0 ? 0 : Math.ceil(Math.max(...boxes.map((b) => b.right)) - width)),
    small: targets.filter((t) => t.width < minTarget || t.height < minTarget).map((t) => `${t.tag}"${t.label}" ${t.width}x${t.height}`),
    buttons: targets,
    cut,
    rowBottom: row === null ? 0 : Math.round(row.getBoundingClientRect().bottom),
    text: row === null ? '' : (row.textContent ?? ''),
  };
}

const harness = await serveHarness(ROOT);
const browser = await chromium.launch();
try {
  for (const mode of MODES) {
    for (const state of STATES) {
      const url = `${harness.origin}/?state=${state}&mode=${mode}`;
      const where = `${state} (${mode})`;
      for (const shot of SHOT_WIDTHS) {
        const context = await browser.newContext({ viewport: shot.viewport, deviceScaleFactor: shot.scale, reducedMotion: 'reduce' });
        await context.route(AGENT_ADDRESSES, (route) => route.abort());
        await context.routeWebSocket(AGENT_ADDRESSES, (ws) => ws.close());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction((s) => document.documentElement.dataset.harnessState === s, state);
        await page.evaluate(() => document.fonts.ready);
        // Two of the rows load lazily: wait for the row a state has, and let the count below say if it never came.
        await page.waitForFunction(([rows, want]) => document.querySelectorAll(rows).length === want, [ROWS, state === 'none' ? 0 : 1], { timeout: ROW_TIMEOUT_MS }).catch(() => undefined);
        const m = await page.evaluate(measure, [ROWS, MIN_TARGET]);
        check(errors.length === 0, `${where} @${shot.name}: the page threw: ${errors[0]}`);
        check(m.rows === (state === 'none' ? 0 : 1), `${where} @${shot.name}: ${m.rows} update row(s), not ${state === 'none' ? 0 : 1}`);
        check(!/[0-9a-f]{8}\b/.test(m.text), `${where} @${shot.name}: the row shows a hash: "${m.text.slice(0, 80)}"`);
        check(m.overflow <= 0, `${where} @${shot.name}: ${m.overflow}px past the viewport`);
        check(m.small.length === 0, `${where} @${shot.name}: tap targets under ${MIN_TARGET}px: ${m.small.join(', ')}`);
        check(m.cut.length === 0, `${where} @${shot.name}: text cut off: ${m.cut.join(' | ')}`);
        if (shot.name === '390') {
          const low = m.buttons.filter((b) => b.height < MIN_PHONE_BUTTON);
          check(low.length === 0, `${where} @390: buttons under ${MIN_PHONE_BUTTON}px high: ${low.map((b) => `"${b.label}" ${b.height}`).join(', ')}`);
        }
        if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `${state}-${mode}-${shot.name}.png`) });
        await context.close();
      }
      const context = await browser.newContext({ viewport: { width: 390, height: 600 }, reducedMotion: 'reduce' });
      await context.route(AGENT_ADDRESSES, (route) => route.abort());
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction((s) => document.documentElement.dataset.harnessState === s, state);
      await page.waitForFunction(([rows, want]) => document.querySelectorAll(rows).length === want, [ROWS, state === 'none' ? 0 : 1], { timeout: ROW_TIMEOUT_MS }).catch(() => undefined);
      for (const width of PHONE_WIDTHS) {
        await page.setViewportSize({ width, height: 600 });
        const m = await page.evaluate(measure, [ROWS, MIN_TARGET]);
        check(m.overflow <= 0, `${where} @${width}: ${m.overflow}px past the viewport`);
        check(m.cut.length === 0, `${where} @${width}: text cut off: ${m.cut.join(' | ')}`);
      }
      await context.close();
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
console.log(`ok: ${checks} checks over ${STATES.length} states, ${MODES.length} modes.`);
