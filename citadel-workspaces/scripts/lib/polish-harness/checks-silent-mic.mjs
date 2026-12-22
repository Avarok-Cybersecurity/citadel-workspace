import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The silent-microphone notice in a live 1:1 call (scenarios 'call-silent-mic' and, for the page
 * without it, 'call-silent-mic-none'): the real header, notice and microphone list.
 *
 * Measured by bounding box and computed style, because a screenshot cannot fail a build:
 * - showing it, and opening the list in it, moves nothing below it (no layout shift);
 * - it is opaque, since it lies over the conversation, in either theme;
 * - its text, buttons and every microphone row are inside the viewport and do not overlap;
 * - every control is a full tap target on a phone;
 * - a long device name is cut inside its own row, not pushed past the edge;
 * - choosing a row marks it.
 */
const TAP_PX = 44;
const DESKTOP_PX = 32;
const SLACK = 0.5;

const tops = (page) => page.evaluate(() => {
  const top = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? null;
  return { conversation: top('call-scenario-conversation'), dock: top('call-dock') };
});

async function measure(page) {
  return page.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
    const notice = document.querySelector('[data-testid="call-health-notice"]');
    const surface = notice?.parentElement;
    const alpha = (colour) => { const m = /rgba?\(([^)]+)\)/.exec(colour); if (!m) return 1; const parts = m[1].split(/[ ,/]+/).filter(Boolean); return parts.length > 3 ? Number(parts[3]) : 1; };
    return {
      notice: notice ? box(notice) : null,
      surfaceAlpha: surface ? alpha(getComputedStyle(surface).backgroundColor) : 0,
      text: notice ? box(notice.querySelector('p')) : null,
      buttons: notice ? [...notice.querySelectorAll('button:not([role="radio"])')].map((b) => ({ name: b.textContent, ...box(b) })) : [],
      rows: [...document.querySelectorAll('[data-testid="call-microphone-option"]')].map((r) => {
        const label = r.querySelector('span');
        return { name: r.textContent, checked: r.getAttribute('aria-checked'), ...box(r), labelRight: label.getBoundingClientRect().right, labelCut: label.scrollWidth > label.clientWidth };
      }),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

const overlaps = (a, b) => a.left < b.right - SLACK && b.left < a.right - SLACK && a.top < b.bottom - SLACK && b.top < a.bottom - SLACK;

function assertInside(m, viewport, at) {
  assert.ok(m.pageOverflow <= 0, `${at}: the page scrolls sideways by ${m.pageOverflow}px`);
  for (const el of [m.notice, m.text, ...m.buttons, ...m.rows]) {
    assert.ok(el.left >= -SLACK && el.right <= viewport.width + SLACK, `${at}: ${el.name ?? 'the notice'} leaves the viewport (${Math.round(el.left)}..${Math.round(el.right)} of ${viewport.width})`);
  }
  for (const b of m.buttons) assert.ok(!overlaps(b, m.text), `${at}: "${b.name}" covers the notice's words`);
  const want = viewport.width < 768 ? TAP_PX : DESKTOP_PX;
  for (const el of [...m.buttons, ...m.rows]) assert.ok(el.height >= want - SLACK, `${at}: "${el.name}" is ${Math.round(el.height)}px tall (need ${want})`);
}

async function silentMicNoticeFitsAndMovesNothing({ page, url, viewport }) {
  const at = `at ${viewport.width}x${viewport.height}`;
  await page.goto(url('call-silent-mic-none'));
  await page.getByTestId('call-scenario-conversation').waitFor();
  await settled(page);
  const without = await tops(page);

  await page.goto(url('call-silent-mic'));
  await page.getByTestId('call-health-notice').waitFor();
  await settled(page);
  const withNotice = await tops(page);
  assert.deepEqual(withNotice, without, `${at}: showing the notice moved the call and conversation (${JSON.stringify(without)} -> ${JSON.stringify(withNotice)})`);

  const closed = await measure(page);
  assert.ok(closed.surfaceAlpha === 1, `${at}: the notice is see-through (background alpha ${closed.surfaceAlpha}) over the conversation`);
  assert.match(await page.getByTestId('call-health-notice').innerText(), /can't hear your microphone/);
  assertInside(closed, viewport, `${at} (closed)`);

  await page.getByTestId('call-choose-microphone').click();
  await page.getByTestId('call-microphone-chooser').waitFor();
  await settled(page);
  assert.deepEqual(await tops(page), without, `${at}: opening the microphone list moved the call and conversation`);
  const open = await measure(page);
  assert.equal(open.rows.length, 3, `${at}: ${open.rows.length} microphone rows (expected 3)`);
  assertInside(open, viewport, `${at} (list open)`);
  for (const r of open.rows) assert.ok(r.labelRight <= r.right + SLACK, `${at}: "${r.name}" runs out of its row`);
  assert.deepEqual(open.rows.map((r) => r.checked), ['false', 'true', 'false'], `${at}: the device in use is not the one marked`);

  await page.getByTestId('call-microphone-option').nth(2).click();
  const chosen = await measure(page);
  assert.deepEqual(chosen.rows.map((r) => r.checked), ['false', 'false', 'true'], `${at}: choosing a microphone did not mark it`);
}

export const SILENT_MIC_CHECKS = { silentMicNoticeFitsAndMovesNothing };
