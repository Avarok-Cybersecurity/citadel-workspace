/**
 * Where a chat opens, measured in a real engine: at the first unread message just below the top
 * with a little context and a "New messages" divider, or at the bottom when nothing is unread;
 * a picture resolving above the reader moves nothing; the "N new messages" chip is a 44px chip
 * that goes by itself, comes back for an arrival, and jumps to the newest.
 */
import { strict as assert } from 'node:assert';
import { inItsTypeface } from './checks-controls.mjs';
import { AxeBuilder } from '@axe-core/playwright';

const REGION = 'Messages with Engine room';
const CHART = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#7c6cf0"/></svg>';
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
/** AUTO_DISMISS_MS in NewMessagesPill.tsx. */
const DISMISS_MS = 6000;

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Opens a scenario; `hold` keeps the late picture's response back until the returned release is called. */
export async function openChat(page, url, scenario, { hold = false } = {}) {
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  await page.route('**/late-chart.png', async (route) => {
    if (hold) await held;
    await route.fulfill({ contentType: 'image/svg+xml', body: CHART }).catch(() => {});
  });
  // Not to `load`: a held picture the chat asks for before it would keep `load` from firing, and the
  // hold ends only after this returns (90 s, UI run 48965614712). Locally it is asked ~45 ms after.
  await page.goto(url(scenario), { waitUntil: 'domcontentloaded' });
  await page.locator('[data-message-id="m29"]').waitFor({ state: 'attached', timeout: 20_000 });
  if (scenario === 'chat-ux-unread') await page.getByTestId('unread-divider').waitFor({ state: 'visible', timeout: 10_000 });
  await inItsTypeface(page);
  await frames(page);
  return release;
}

export async function closeChat(page) {
  await page.unroute('**/late-chart.png');
}

/** The viewport's scroll state and each named element's top (or bottom) relative to the viewport's top. */
export function measure(page, ids = []) {
  return page.evaluate(([label, wanted]) => {
    const vp = document.querySelector(`[role="region"][aria-label="${label}"]`);
    const top = vp.getBoundingClientRect().top;
    const rows = [...vp.querySelectorAll('[data-message-id]')];
    const at = (id) => rows.find((e) => e.getAttribute('data-message-id') === id)?.getBoundingClientRect();
    const divider = vp.querySelector('[data-testid="unread-divider"]')?.getBoundingClientRect();
    return {
      fromBottom: vp.scrollHeight - vp.scrollTop - vp.clientHeight,
      scrollHeight: vp.scrollHeight,
      clientHeight: vp.clientHeight,
      divider: divider ? divider.top - top : null,
      tops: Object.fromEntries(wanted.map((id) => [id, at(id).top - top])),
      bottoms: Object.fromEntries(wanted.map((id) => [id, at(id).bottom - top])),
    };
  }, [REGION, ids]);
}

async function theChatOpensAtTheFirstUnread({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-unread');
    const m = await measure(page, ['m21', 'm22']);
    assert.ok(m.divider !== null, 'no "New messages" divider');
    assert.ok(m.divider >= 0 && m.divider <= 120, `the divider sits ${m.divider}px below the top, not just below it`);
    assert.ok(m.tops.m22 > m.divider, 'the first unread message is not under the divider');
    assert.ok(m.bottoms.m21 > 0, `no context above the first unread: m21 ends ${m.bottoms.m21}px from the top`);
    assert.ok(m.fromBottom > 100, `opened at the bottom (${m.fromBottom}px from it), past the unread`);
    const chip = page.getByTestId('new-messages-pill');
    await chip.waitFor({ state: 'visible', timeout: 3000 });
    assert.equal((await chip.textContent()).trim(), '8 new messages');
    const box = await chip.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, `the chip is a ${box.width}x${box.height} target`);
    const { violations } = await new AxeBuilder({ page }).include(`[aria-label="${REGION}"]`).include('[data-testid="new-messages-live"]').withTags(WCAG).analyze();
    const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
  } finally { await closeChat(page); }
}

async function theChatOpensAtTheBottomWithNothingUnread({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    const m = await measure(page);
    assert.equal(m.divider, null, 'a "New messages" divider with nothing unread');
    assert.ok(m.fromBottom <= 24, `opened ${m.fromBottom}px above the bottom with nothing unread`);
    assert.equal(await page.getByTestId('new-messages-pill').count(), 0, 'a new-messages chip with nothing unread');
  } finally { await closeChat(page); }
}

async function aLatePictureDoesNotMoveTheUnread({ page, url }) {
  try {
    const release = await openChat(page, url, 'chat-ux-unread', { hold: true });
    const before = await measure(page, ['m22']);
    release();
    await page.waitForFunction(() => { const img = document.querySelector('img[alt="Run chart"]'); return img !== null && img.complete && img.naturalHeight > 0; }, undefined, { timeout: 10_000 });
    await frames(page);
    const after = await measure(page, ['m22']);
    assert.ok(after.scrollHeight - before.scrollHeight > 50, `the picture grew the list by only ${after.scrollHeight - before.scrollHeight}px: nothing was tested`);
    assert.ok(Math.abs(after.tops.m22 - before.tops.m22) <= 2, `the first unread jumped ${after.tops.m22 - before.tops.m22}px when the picture above it resolved`);
  } finally { await closeChat(page); }
}

async function theNewMessagesChipGoesByItselfAndComesBack({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-unread');
    const chip = page.getByTestId('new-messages-pill');
    await chip.waitFor({ state: 'visible', timeout: 3000 });
    const shown = Date.now();
    await chip.waitFor({ state: 'detached', timeout: DISMISS_MS + 4000 });
    const lasted = Date.now() - shown;
    assert.ok(lasted >= DISMISS_MS - 1500, `the chip went after ${lasted}ms, before it could be read`);
    await page.evaluate(() => window.harnessArrive('Fresh news from the engine room'));
    await chip.waitFor({ state: 'visible', timeout: 3000 });
    assert.equal((await chip.textContent()).trim(), '9 new messages');
    await chip.click();
    // Reduced motion: the jump is immediate, never an animated scroll.
    const m = await measure(page);
    assert.ok(m.fromBottom <= 24, `the chip left the reader ${m.fromBottom}px above the newest`);
    await chip.waitFor({ state: 'detached', timeout: 3000 });
  } finally { await closeChat(page); }
}

export const CHAT_UX_OPEN_CHECKS = {
  theChatOpensAtTheFirstUnread,
  theChatOpensAtTheBottomWithNothingUnread,
  aLatePictureDoesNotMoveTheUnread,
  theNewMessagesChipGoesByItselfAndComesBack,
};
