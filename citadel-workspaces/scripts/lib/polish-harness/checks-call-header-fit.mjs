/**
 * A call's header never draws one control over another. Beside the sidebar at a 768px window the
 * conversation is about 500px wide; the desktop row did not fit, and the "Direct" path chip, which
 * cannot shrink below its word, left its column and sat under "Call health" (staging, live audit
 * 2026-12-25: 28px of overlap, an axe target-size failure). A strip that narrow takes the phone's
 * arrangement (More holds the rest); one just wide enough keeps the desktop row and its chip.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

function overlaps(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll('[data-testid="call-stage"]')].flatMap((stage) => {
    const edge = stage.getBoundingClientRect();
    // The chip is a button where the path dialog is wired, a span where it only explains: both are drawn.
    const boxes = [...stage.querySelectorAll('button, a, [data-testid="call-path-chip"]')]
      .filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })
      .map((e) => ({ e, n: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30), b: e.getBoundingClientRect() }));
    const out = boxes.filter((x) => x.b.left < edge.left - 0.5 || x.b.right > edge.right + 0.5).map((x) => `"${x.n}" leaves the header`);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const c = boxes[j];
      if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
      const ox = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left);
      const oy = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
      if (ox > 0.5 && oy > 0.5) out.push(`"${a.n}" [${Math.round(a.b.left)}, ${Math.round(a.b.right)}] and "${c.n}" [${Math.round(c.b.left)}, ${Math.round(c.b.right)}]`);
    }
    return out;
    });
  });
}

async function aCallHeadersControlsDoNotOverlap({ page, url, viewport }) {
  if (viewport.width < 768) return;
  await page.goto(url('call-header-connected-narrow'));
  // The call's live words, and its path once known, appear a moment after the page draws.
  await page.getByTestId('call-status-words').waitFor({ state: 'attached', timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="call-path-chip"], [data-testid="call-more"]') !== null, undefined, { timeout: 15_000 });
  await settled(page);
  assert.deepEqual(await overlaps(page), [], 'a narrow call header draws controls over each other');
  assert.equal(await page.getByTestId('call-more').isVisible(), true, 'a narrow call header keeps the rest behind More');
  for (const scenario of ['call-header-connected-720', 'call-header-connected']) {
    await page.goto(url(scenario));
    // Call health and the path chip appear once the call is live and its path known.
    await page.getByTestId('call-health-open').waitFor({ state: 'visible', timeout: 15_000 });
    await page.getByTestId('call-path-chip').waitFor({ state: 'visible', timeout: 15_000 });
    await settled(page);
    assert.deepEqual(await overlaps(page), [], `${scenario}: the call header draws controls over each other`);
  }
}
aCallHeadersControlsDoNotOverlap.colourBlind = true;

export const CALL_HEADER_FIT_CHECKS = { aCallHeadersControlsDoNotOverlap };
