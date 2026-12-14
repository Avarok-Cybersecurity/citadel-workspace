#!/usr/bin/env node
/**
 * The pq-oauth consent pop-up (src/oauth-popup) on its harness (lib/oauth-consent-harness): every
 * screen, two with the human check, "Sign in with another device" walked from its offer through the
 * code, the six digits and the wait to the sign-in after it (and a pairing the person stopped),
 * dark and light, at 1280 and 390 wide, held to check:mobile's
 * rules (no sideways scroll at 320/360/375/390, no tap target under 24x24) and check:a11y's (axe WCAG 2.2 AA, serious and
 * critical fail). `--shots <dir>` also writes a screenshot of each screen at 1280 and 390.
 */
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveHarness } from './lib/docs-harness/serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), 'lib', 'oauth-consent-harness');
const DEVICE_STEPS = ['device-no-drop-box', 'device-code', 'device-compare', 'device-waiting', 'device-stopped', 'device-paired'];
const STEPS = ['sign-in', 'sign-in-error', 'sign-in-turnstile', 'sign-in-offer-device', ...DEVICE_STEPS, 'allow', 'done', 'refused', 'proving'];
/** The screens with the human check, whose stand-in is drawn the real widget's size (300x65). */
const CHECKED_STEPS = new Set(['sign-in-turnstile', 'device-paired']);
const MODES = ['dark', 'light'];
const SHOT_WIDTHS = [{ name: '1280', viewport: { width: 1280, height: 900 }, scale: 1 }, { name: '390', viewport: { width: 390, height: 844 }, scale: 2 }];
const PHONE_WIDTHS = [320, 360, 375, 390];
const MIN_TARGET = 24;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const shotsAt = process.argv.indexOf('--shots');
const SHOTS = shotsAt === -1 ? null : process.argv[shotsAt + 1];
if (SHOTS !== null) mkdirSync(SHOTS, { recursive: true });

const failures = [];
let checks = 0;
const check = (ok, what) => { checks += 1; if (!ok) failures.push(what); };

/** In the page: how far anything reaches past the viewport, and every interactive element under the floor. */
function measure(min) {
  const root = document.documentElement;
  const interactive = 'button,a,input,[role="button"],[role="switch"]';
  const small = [...document.querySelectorAll(interactive)].filter((el) => {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    return box.width < min || box.height < min;
  }).map((el) => {
    const box = el.getBoundingClientRect();
    return `${el.tagName}"${(el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 24)}" ${Math.round(box.width)}x${Math.round(box.height)}`;
  });
  // html is overflow-x: hidden (index.css), so the root's scrollWidth cannot see a box wider than
  // the viewport: every box's own edges are measured instead.
  const width = root.clientWidth;
  const past = [...document.querySelectorAll('#root *')].map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && (box.right > width + 0.5 || box.left < -0.5));
  return { overflow: Math.max(root.scrollWidth - width, past.length === 0 ? 0 : Math.ceil(Math.max(...past.map((b) => b.right)) - width)), small };
}

/**
 * From the sign-in screen to `step`'s pairing screen, as a person gets there: the new window shows
 * its code, the other device (the harness's in-page ApproveFlow) scans it, and each says yes or no.
 */
async function walkPairing(page, step) {
  await page.getByTestId('consent-with-device').click();
  if (step === 'device-no-drop-box') {
    await page.getByTestId('pairing-stopped').waitFor();
    return;
  }
  await page.getByTestId('pairing-show-code').click();
  await page.getByTestId('pairing-qr').waitFor();
  if (step === 'device-code') return;
  const qr = await page.getByTestId('pairing-code-text').inputValue();
  await page.evaluate((text) => window.__otherDevice.scan(text), qr);
  await page.getByTestId('pairing-compare').waitFor();
  if (step === 'device-compare') return;
  if (step === 'device-stopped') {
    await page.getByTestId('pairing-codes-differ').click();
    await page.getByTestId('pairing-stopped').waitFor();
    return;
  }
  await page.getByTestId('pairing-codes-match').click();
  await page.locator('[data-testid="sign-in-with-device"][data-step="waiting"]').waitFor();
  if (step === 'device-waiting') return;
  await page.evaluate(() => window.__otherDevice.answer(true));
  await page.getByTestId('consent-device-paired').waitFor();
}

async function open(page, origin, step, mode) {
  await page.goto(`${origin}/?step=${step}&mode=${mode}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__consentReady === true);
  await page.locator('[data-testid="consent-host"]').waitFor();
  if (DEVICE_STEPS.includes(step)) await walkPairing(page, step);
  // Discovery answers after the first render; everything is measured with the widget it brings.
  // Not there in time is not thrown: the widget count below reports it.
  if (CHECKED_STEPS.has(step)) await page.locator('[data-testid="turnstile"] [data-theme]').waitFor({ timeout: 10_000 }).catch(() => undefined);
  // Entrance animations finish before anything is measured: axe composites colours mid-fade.
  // A spinner runs forever, so only animations with an end are waited for.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => undefined))));
  await page.evaluate(() => document.fonts.ready);
}

const harness = await serveHarness(ROOT);
const browser = await chromium.launch();
try {
  for (const mode of MODES) {
    for (const width of SHOT_WIDTHS) {
      const context = await browser.newContext({ viewport: width.viewport, deviceScaleFactor: width.scale, colorScheme: mode });
      const page = await context.newPage();
      for (const step of STEPS) {
        await open(page, harness.origin, step, mode);
        const host = await page.locator('[data-testid="consent-host"]').innerText();
        check(host.includes('stealth.work.avarok.net'), `${mode} ${width.name} ${step}: the workspace host is shown (${host})`);
        const widgets = await page.locator('[data-testid="turnstile"]').count();
        check(widgets === (CHECKED_STEPS.has(step) ? 1 : 0), `${mode} ${width.name} ${step}: ${widgets} human-check widget(s) on screen`);
        if (CHECKED_STEPS.has(step) && widgets === 1) {
          const theme = await page.locator('[data-testid="turnstile"] [data-theme]').getAttribute('data-theme', { timeout: 1_000 });
          check(theme === mode, `${mode} ${width.name} ${step}: the human check is drawn in its ${theme} theme`);
        }
        if (SHOTS !== null) await page.screenshot({ path: join(SHOTS, `consent-${step}-${width.name}-${mode}.png`), fullPage: true });
        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        check(serious.length === 0, `${mode} ${width.name} ${step}: axe ${serious.map((v) => `${v.id} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')})`).join('; ')}`);
      }
      await context.close();
    }
    for (const width of PHONE_WIDTHS) {
      const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: mode });
      const page = await context.newPage();
      for (const step of STEPS) {
        await open(page, harness.origin, step, mode);
        const { overflow, small } = await page.evaluate(measure, MIN_TARGET);
        check(overflow <= 0, `${mode} ${width}px ${step}: scrolls sideways by ${overflow}px`);
        check(small.length === 0, `${mode} ${width}px ${step}: targets under ${MIN_TARGET}px: ${small.join(', ')}`);
        if (CHECKED_STEPS.has(step)) {
          // The widget is a fixed 300px: no viewport check sees it overhang the card it sits in.
          const overhang = await page.evaluate(() => {
            const card = document.querySelector('main > div')?.getBoundingClientRect();
            const widget = document.querySelector('[data-testid="turnstile"] > div > *')?.getBoundingClientRect();
            if (!card || !widget) return Infinity;
            return Math.max(card.left - widget.left, widget.right - card.right);
          });
          check(overhang <= 0.5, `${mode} ${width}px ${step}: the human check overhangs its card by ${overhang}px`);
        }
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  await harness.close();
}

if (failures.length > 0) {
  console.error(`FAIL: ${failures.length} of ${checks} consent pop-up checks:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`All ${checks} consent pop-up checks passed: ${STEPS.length} screens, ${MODES.length} modes, axe at 1280 and 390, overflow and tap targets at ${PHONE_WIDTHS.join('/')}px.`);
