import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * What lies at the bottom of the first screen while notices are up (scenarios-first-screen-notices):
 * the agent's "not being copied" notice and a toast. They share ONE place, the app's toast stack
 * (bottom right on a computer, top on a phone), rather than each taking a spot of its own; and none
 * covers a footer link (the legal pages and the device's settings stay reachable). Measured by
 * bounding box at 1280 and 390, both engines.
 */
const read = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, name: (el.innerText || '').trim().slice(0, 32) }; };
  const shown = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  return {
    footer: [...document.querySelectorAll('footer a')].filter(shown).map(box),
    notices: [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].filter(shown).map(box),
    mirror: [...document.querySelectorAll('[data-testid="agent-not-copying"]')].filter(shown).map((el) => el.closest('[data-sonner-toaster]') !== null),
    places: new Set([...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map((el) => el.closest('[data-sonner-toaster]'))).size,
  };
};

const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

async function theNoticesShareOnePlaceClearOfTheFooter({ page, url }) {
  await page.goto(url('first-screen-notices'));
  await page.getByRole('heading', { level: 2, name: 'Welcome back' }).waitFor();
  await page.getByTestId('agent-not-copying').waitFor();
  await page.locator('[data-sonner-toast]').first().waitFor();
  await settled(page);
  const s = await page.evaluate(read);
  assert.ok(s.footer.length >= 3, `${s.footer.length} footer links drawn`);
  assert.deepEqual(s.mirror, [true], 'the "not being copied" notice is not in the toast stack');
  assert.equal(s.notices.length, 2, `${s.notices.length} toasts drawn, of the notice and the toast`);
  assert.equal(s.places, 1, `the notices sit in ${s.places} places`);
  const covered = s.footer.flatMap((link) => s.notices.filter((n) => overlaps(n, link)).map((n) => `"${n.name}" covers "${link.name}"`));
  assert.deepEqual(covered, [], covered.join(' | '));
}
theNoticesShareOnePlaceClearOfTheFooter.colourBlind = true;

export const FIRST_SCREEN_NOTICE_CHECKS = { theNoticesShareOnePlaceClearOfTheFooter };
