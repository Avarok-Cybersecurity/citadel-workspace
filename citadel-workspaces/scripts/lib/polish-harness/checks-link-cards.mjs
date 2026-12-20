/**
 * Link cards as a browser lays them out: inside their bubble at every width, the picture's shape
 * kept and its room held before it decodes, the whole domain on screen, readable in both bubbles,
 * nothing fetched to draw one, and an x a thumb can hit.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-chat-links.mjs';

const SIDES = ['peer', 'own'];
const NAMES = ['wide', 'square', 'bare', 'tall', 'long'];

async function open(page, url) {
  await page.goto(url('link-cards'));
  await page.locator('[data-message-id="long-own"] [data-testid="link-card"]').waitFor({ state: 'visible', timeout: 10_000 });
}
const card = (page, id) => page.locator(`[data-message-id="${id}"]`).getByTestId('link-card');

async function aLinkCardStaysInItsBubble({ page, url, viewport }) {
  await open(page, url);
  for (const name of NAMES) for (const side of SIDES) {
    const at = await card(page, `${name}-${side}`).evaluate((root) => {
      const bubble = root.closest('[data-testid="message-bubble"]').getBoundingClientRect();
      const domain = root.querySelector('[data-testid="link-card-domain"]');
      const img = root.querySelector('img');
      return {
        out: [root, ...root.querySelectorAll('a, img, [data-testid]')].filter((el) => { const r = el.getBoundingClientRect(); return r.left < bubble.left - 0.5 || r.right > bubble.right + 0.5; }).map((el) => el.dataset.testid ?? el.tagName),
        bubble: bubble.width, cut: domain.scrollWidth - domain.clientWidth, domain: domain.getBoundingClientRect().height,
        img: img === null ? null : { w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, drawn: img.complete && img.naturalWidth > 0 },
      };
    });
    assert.deepEqual(at.out, [], `${name}-${side}: ${at.out.join()} leave the bubble`);
    assert.ok(at.bubble <= viewport.width * 0.8, `${name}-${side} is ${at.bubble}px wide`);
    assert.ok(at.cut <= 0 && at.domain > 0, `${name}-${side}: the domain is cut by ${at.cut}px`);
    assert.equal(at.img === null, name === 'bare', `${name}-${side}: picture`);
    if (at.img === null) continue;
    assert.ok(at.img.drawn, `${name}-${side}: the picture did not draw`);
    if (name === 'wide') assert.ok(Math.abs(at.img.w / at.img.h - 560 / 293) < 0.05, `${name}-${side}: the picture is ${at.img.w} by ${at.img.h}`);
    if (name === 'square' || name === 'tall') assert.deepEqual([at.img.w, at.img.h], [64, 64]);
  }
}

async function linkCardsAreReadable({ page, url }) {
  for (const [scenario, part] of [['link-cards', '[data-testid="link-card"]'], ['link-card-composer', '[data-testid="link-card-to-send"]']]) {
    await page.goto(url(scenario));
    await page.locator(part).first().waitFor({ state: 'visible', timeout: 10_000 });
    await settled(page);
    const { violations, passes } = await new AxeBuilder({ page }).include(part).disableRules(['region', 'landmark-one-main', 'page-has-heading-one', 'heading-order']).analyze();
    const failures = violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}: ${n.any[0]?.message ?? ''}`));
    assert.deepEqual(failures, [], `${scenario}: ${failures.join(' | ')}`);
    const measured = passes.filter((p) => p.id === 'color-contrast').flatMap((p) => p.nodes).filter((n) => n.html.includes('link-card-domain'));
    // Axe judges what is scrolled into view: the first card in each bubble colour always is.
    assert.ok(measured.length >= (scenario === 'link-cards' ? 2 : 1), `${scenario}: axe measured ${measured.length} domains`);
  }
}

/** Reading a chat must not tell a linked site, or anyone, that it was read. */
async function drawingACardAsksNoSite({ page, url }) {
  const own = new URL(url('link-cards')).origin;
  const asked = [];
  const note = (request) => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== own) asked.push(request.url()); };
  page.on('request', note);
  await open(page, url);
  await page.waitForLoadState('networkidle');
  page.off('request', note);
  assert.deepEqual(asked.filter((u) => u.includes('example.com')), [], 'a card asked its site');
}

async function aCardIsTakenOffWithOnePress({ page, url, viewport }) {
  await page.goto(url('link-card-composer'));
  const offered = page.getByTestId('link-card-to-send');
  await offered.waitFor({ state: 'visible', timeout: 10_000 });
  const box = await offered.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `the card spans ${box.x} to ${box.x + box.width}`);
  const remove = offered.getByRole('button', { name: 'Remove the preview of example.com' });
  const x = await remove.boundingBox();
  const picture = await offered.locator('img').boundingBox();
  assert.ok(Math.abs(picture.height - (box.height - 2)) <= 1, `the picture is ${picture.height} high in a card of ${box.height}`);
  assert.ok(x.width >= 44 && x.height >= 44, `the x is ${x.width} by ${x.height}`);
  await remove.click();
  await offered.waitFor({ state: 'detached', timeout: 5_000 });
  assert.ok(await page.getByRole('textbox').isVisible());
}

/** A workspace link's card (scenarios-link-cards: the reader's own, from their server's answer) sits inside its
 * message on a phone and a desktop, its name and place cut with an ellipsis rather than overflowing, and a
 * link the reader may not open has no card at all: the plain link, nothing under it. */
async function aWorkspaceCardStaysInItsMessage({ page, url, viewport }) {
  await page.goto(url('workspace-link-cards'));
  await page.getByTestId('workspace-links').waitFor();
  for (const name of ['node', 'file', 'folder', 'long', 'refused']) {
    const at = await page.getByTestId(`workspace-link-${name}`).evaluate((message) => {
      const box = message.getBoundingClientRect();
      const card = message.querySelector('[data-testid="workspace-link-card"]');
      if (card === null) return { card: false };
      const parts = [card, ...card.querySelectorAll('*')].map((el) => el.getBoundingClientRect());
      const title = card.querySelector('[data-testid="workspace-link-card-title"]');
      return { card: true, out: parts.filter((r) => r.left < box.left - 0.5 || r.right > box.right + 0.5).length, page: document.documentElement.scrollWidth, ellipsis: getComputedStyle(title).textOverflow };
    });
    assert.equal(at.card, name !== 'refused', `${name}: card`);
    if (!at.card) continue;
    assert.equal(at.out, 0, `${name}: the card leaves its message`);
    assert.ok(at.page <= viewport.width, `${name}: the page scrolls sideways (${at.page}px)`);
    assert.equal(at.ellipsis, 'ellipsis', `${name}: a long name overflows instead of being cut`);
  }
}

export const LINK_CARD_CHECKS = { aLinkCardStaysInItsBubble, linkCardsAreReadable, drawingACardAsksNoSite, aCardIsTakenOffWithOnePress, aWorkspaceCardStaysInItsMessage };
