import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { settled } from './checks-controls.mjs';

/**
 * Privacy's diagnostics rows, drawn with the server's answers (scenarios-settings: settings-diagnostics),
 * where the settings page draws them without any. Every control is 24px both ways with a mouse and
 * 44px with a finger (a switch's track keeps its drawn size). "Read the terms" was a 92x16 inline word
 * (responsive.spec.ts, CI run 48907270061), and no gate saw it: with no server it is never drawn.
 */
const PHONE = { width: 375, height: 667 };
const CONTROLS = '[data-testid="diagnostics-privacy"] :is(button, a[href], [role="button"], [role="switch"])';

const measure = (selector) => [...document.querySelectorAll(selector)].map((el) => {
  const r = el.getBoundingClientRect();
  return { name: (el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 24), w: r.width, h: r.height, isSwitch: el.getAttribute('role') === 'switch' };
});

async function controlsOn(page, url) {
  await page.goto(url('settings-diagnostics'));
  await page.getByTestId('accepted-terms').getByRole('button', { name: 'Read the terms' }).waitFor();
  await settled(page);
  return page.evaluate(measure, CONTROLS);
}

async function diagnosticsControlsMeetTheFloors({ page, url, viewport }) {
  if (viewport.width >= 600) return;
  await page.setViewportSize(PHONE);
  try {
    const mouse = await controlsOn(page, url);
    assert.ok(mouse.length >= 3, `${mouse.length} controls drawn; the switch, Delete and Read the terms are expected`);
    const small = mouse.filter((c) => c.w < 24 || c.h < 24).map((c) => `"${c.name}" ${Math.round(c.w)}x${Math.round(c.h)}`);
    assert.deepEqual(small, [], `under 24px with a mouse at 375px: ${small.join(', ')}`);
  } finally {
    await page.setViewportSize(viewport);
  }
  const context = await newParityContext(page.context().browser(), { viewport: PHONE, hasTouch: true });
  try {
    const finger = await controlsOn(await context.newPage(), url);
    const small = finger.filter((c) => !c.isSwitch && (c.w < 44 || c.h < 44)).map((c) => `"${c.name}" ${Math.round(c.w)}x${Math.round(c.h)}`);
    assert.deepEqual(small, [], `under 44px with a finger at 375px: ${small.join(', ')}`);
  } finally {
    await context.close();
  }
}

export const DIAGNOSTICS_CHECKS = { diagnosticsControlsMeetTheFloors };
