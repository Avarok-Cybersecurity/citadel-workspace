/**
 * The signed-out pages, measured where a first-time visitor meets them (lib/signed-out-world.mjs):
 * a hosted origin, Chrome's local-network permission still to ask, and the in-page agent or none.
 *
 * Every assertion is a box (getBoundingClientRect), because each defect here was visible, named
 * and enabled, and so passed every presence check:
 *  1. The agent pill sat on the page's own header and Back link on /agent, the legal pages,
 *     /device-settings and not-found: they published no header height for it to sit under.
 *  2. On a touch screen the pill was 32px tall and its × 32px square.
 *  3. The first screen's card ran past the fold at 1280×800, the most common laptop size.
 *  4. At 768 the headline broke one or two words a line and the footer's links wrapped mid-label.
 *  5. The card grew by the Allow-access block when it was drawn, and the page jumped (CLS 0.13-0.17);
 *     and, on a slow load, by the sign-in form arriving after its shorter stand-in (CLS 0.048).
 *  6. Touch targets under 44px on a touch screen, which the 24px floor of check:mobile allows.
 *
 * Each case is judged on its own: one that cannot be reached is a named failure, not the end of
 * the run.
 */
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnPreview } from './lib/preview-world.mjs';
import { freePort } from './lib/free-port.mjs';
import { SIGNED_OUT_ORIGIN, settle, signedOutContext } from './lib/signed-out-world.mjs';

const APP_ROOT = process.cwd();
const PORT = await freePort();
const TOUCH = 44;
/** Web Vitals' "good" CLS is 0.1; a first screen drawn from its first frame should not come near it. */
const CLS_LIMIT = 0.02;
const PHONE = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const DESKTOP = (width, height) => ({ viewport: { width, height } });

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });
async function judged(name, run) {
  try { await run(); } catch (error) {
    record(`${name}: reached and measured`, false, error instanceof Error ? error.message.split('\n').slice(0, 4).join(' | ') : String(error));
  }
}

/** Runs in the page: the pill's box, and every control or heading outside it that the box overlaps. */
function pillOverlaps(touch) {
  const pill = document.querySelector('[data-pill]');
  const box = pill.getBoundingClientRect();
  const hit = (r) => r.width > 0 && r.height > 0 && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
  const covered = [...document.querySelectorAll('a[href], button, input, h1, h2, [role="tab"]')]
    .filter((el) => !pill.contains(el) && hit(el.getBoundingClientRect()))
    .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}"`);
  const small = touch ? [...pill.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44)
    .map((b) => `"${(b.getAttribute('aria-label') || b.textContent).trim().slice(0, 24)}" ${Math.round(b.getBoundingClientRect().height)}px`) : [];
  return { pill: `${pill.dataset.pill} [${Math.round(box.top)},${Math.round(box.bottom)}]`, covered, small };
}

/**
 * Runs in the page: controls under `min` px tall, skipping words inside a sentence (WCAG 2.5.8's
 * inline exception) and `.tap-floor` (index.css): a switch's track is its look, held to 24px.
 */
function shortTargets(min) {
  return [...document.querySelectorAll('a[href], button, [role="tab"], [role="switch"], input[type="checkbox"]')]
    .filter((el) => !el.closest('[inert], [aria-hidden="true"]') && !el.classList.contains('tap-floor') && getComputedStyle(el).display !== 'inline')
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < min; })
    .map((el) => `"${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 28) || el.dataset.testid || el.getAttribute('role') || el.tagName.toLowerCase()}" ${Math.round(el.getBoundingClientRect().height)}px`);
}

/** Runs in the page: how many lines an element's text takes. */
function lineCount(selector) {
  return [...document.querySelectorAll(selector)].map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { text: el.textContent.trim().slice(0, 20), lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size };
  });
}

/**
 * The sign-in form is a chunk of its own (pages/Landing.tsx) and the card holds its shape until it
 * arrives. On a fast load it is in before the accounts are known and the shape is never drawn; on a
 * slow one it is, and a shape 52px shorter than the form jumped the page twice (CI run 49619633592,
 * CLS 0.048 at 1280×800, passing on faster runs). Held until the card has drawn the shape, so every
 * run measures the slow load, not whichever one the runner happened to give.
 */
const SIGN_IN_CHUNK = /\/assets\/LandingSignIn-[^/]+\.js$/;

async function firstScreen(context) {
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__shifts = [];
    const name = (node) => (node ? `${node.nodeName.toLowerCase()}${node.dataset?.testid ? `[${node.dataset.testid}]` : ''} "${(node.textContent || '').trim().slice(0, 32)}"` : '(removed)');
    const box = (r) => `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__shifts.push({ at: Math.round(entry.startTime), value: entry.value,
          sources: entry.sources.map((s) => `${name(s.node)} ${box(s.previousRect)} -> ${box(s.currentRect)}`) });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  let requested;
  const asked = new Promise((resolve) => { requested = resolve; });
  await page.route(SIGN_IN_CHUNK, async (route) => {
    requested();
    await released;
    await route.fallback().catch(() => undefined);
  });
  await page.goto(`${SIGNED_OUT_ORIGIN}/`);
  await page.locator('[data-testid="first-screen"]:not([data-layout="pending"])').waitFor({ state: 'visible', timeout: 30_000 });
  const held = await Promise.race([asked.then(() => true), page.waitForTimeout(10_000).then(() => false)]);
  if (!held) throw new Error(`no request matched ${SIGN_IN_CHUNK}: the sign-in chunk was renamed, so its slow load is not measured`);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  release();
  await page.getByTestId('login-form').waitFor({ state: 'visible', timeout: 30_000 });
  await settle(page);
  return page;
}

/** Each shift and what moved in it: the node, and its box before and after (clipped to the viewport). */
function shiftSources(shifts) {
  return shifts.flatMap((s) => [`    at ${s.at}ms, ${s.value.toFixed(4)}:`, ...s.sources.map((line) => `      ${line}`)]);
}

async function main() {
  if (!existsSync(join(APP_ROOT, 'dist', 'index.html'))) throw new Error('dist/ is missing: run `npm run build` first.');
  const preview = spawnPreview(APP_ROOT, PORT);
  for (let i = 0; i < 80; i += 1) {
    try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch();
  try {
    // 1, 2: the pill on every page without the app's top bar, at every width.
    for (const [label, device, touch] of [['320', PHONE(320, 640), true], ['390', PHONE(390, 844), true], ['768', PHONE(768, 1024), true], ['1280', DESKTOP(1280, 800), false]]) {
      const context = await signedOutContext(browser, PORT, device, { inPageAgent: false });
      const page = await context.newPage();
      for (const path of ['/agent', '/legal/terms', '/device-settings', '/this-route-does-not-exist']) {
        await judged(`${label}px ${path} pill`, async () => {
          await page.goto(`${SIGNED_OUT_ORIGIN}${path}`);
          await page.locator('[data-pill]').waitFor({ state: 'visible', timeout: 30_000 });
          await settle(page);
          const { pill, covered, small } = await page.evaluate(pillOverlaps, touch);
          record(`${label}px ${path}: the pill covers nothing of the page`, covered.length === 0, covered.length ? `${pill} over ${covered.join('; ')}` : pill);
          if (touch) record(`${label}px ${path}: the pill's controls are ${TOUCH}px on touch`, small.length === 0, small.join('; '));
        });
      }
      await context.close();
    }

    // 3, 5: 1280×800 and a narrow computer window, the card with its Allow-access block. With motion
    // reduced the card's height swaps at once, as in Lite motion on a 4-core machine: the worst case,
    // where a block drawn late is one shift of its whole height. In Full motion the glide spreads it.
    for (const [label, device] of [['1280x800', DESKTOP(1280, 800)], ['390x844', PHONE(390, 844)]]) {
      const context = await signedOutContext(browser, PORT, { ...device, reducedMotion: 'reduce' }, { inPageAgent: true });
      await judged(`${label} first screen`, async () => {
        const page = await firstScreen(context);
        const shifts = await page.evaluate(() => window.__shifts);
        const total = shifts.reduce((sum, s) => sum + s.value, 0);
        record(`${label}: the first screen does not jump (CLS ≤ ${CLS_LIMIT})`, total <= CLS_LIMIT,
          `CLS ${total.toFixed(3)}${shifts.length ? `; largest ${Math.max(...shifts.map((s) => s.value)).toFixed(3)}` : ''}`);
        if (total > CLS_LIMIT) console.log([`  ${label}: what moved`, ...shiftSources(shifts)].join('\n'));
        if (label === '1280x800') {
          const fold = await page.evaluate(() => ({
            card: Math.round(document.querySelector('[data-testid="first-screen-card"]').getBoundingClientRect().bottom),
            block: document.querySelector('[data-testid="allow-access"]') !== null,
          }));
          record('1280x800: the card, Allow-access block included, fits above the fold', fold.block && fold.card <= 800, `card ends at ${fold.card}px${fold.block ? '' : '; no Allow-access block drawn'}`);
        }
      });
      await context.close();
    }

    // 4, 6: a tablet's headline and footer; touch targets on every signed-out page at 390.
    {
      const context = await signedOutContext(browser, PORT, PHONE(768, 1024), { inPageAgent: true });
      await judged('768 first screen', async () => {
        const page = await firstScreen(context);
        const [title] = await page.evaluate(lineCount, 'main h1');
        record('768: the headline takes at most three lines', title.lines <= 3, `${title.lines} lines`);
        const wrapped = (await page.evaluate(lineCount, 'footer a')).filter((l) => l.lines > 1);
        record('768: no footer link wraps', wrapped.length === 0, wrapped.map((l) => `"${l.text}" ${l.lines} lines`).join('; '));
      });
      await context.close();
    }
    {
      const context = await signedOutContext(browser, PORT, PHONE(390, 844), { inPageAgent: true });
      for (const path of ['/', '/legal/terms', '/create', '/agent', '/device-settings/appearance']) {
        await judged(`390 ${path} targets`, async () => {
          const page = path === '/' ? await firstScreen(context) : await context.newPage();
          if (path !== '/') { await page.goto(`${SIGNED_OUT_ORIGIN}${path}`); await page.locator('main').first().waitFor(); await page.waitForTimeout(3_000); await settle(page); }
          const small = await page.evaluate(shortTargets, TOUCH);
          record(`390 ${path}: touch targets are ${TOUCH}px tall`, small.length === 0, small.join('; '));
          await page.close();
        });
      }
      await context.close();
    }
  } finally {
    await browser.close();
    preview.kill();
  }
}

await main().catch((error) => record('the check ran', false, String(error)));
const width = Math.max(...results.map((r) => r.name.length));
console.log('\n  Signed-out geometry — production bundle at a hosted origin\n');
for (const r of results) console.log(`  ${r.name.padEnd(width)}  ${r.ok ? 'ok' : 'FAIL'}  ${r.detail}`);
const failed = results.length === 0 || results.some((r) => !r.ok);
console.log(failed ? '\n  Signed-out geometry checks failed.\n' : '\n  All signed-out geometry checks passed.\n');
process.exit(failed ? 1 : 0);
