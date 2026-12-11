/**
 * A message's text as a browser lays it out: lines where they were typed, one spacing rhythm, an
 * address that never widens a bubble, links that can be read, told apart and pressed on both bubble
 * colours, and a new tab that cannot reach back.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

const SIDES = ['peer', 'own'];
/** Fonts in and nothing moving or fading: until then a colour or a box is measured half way. */
export const settled = async (page) => {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), undefined, { timeout: 5000 });
};
const near = (a, b) => Math.abs(a - b) <= 1;

async function open(page, url) {
  await page.goto(url('chat-links'));
  await page.locator('[data-message-id="reported-own"]').waitFor({ state: 'visible', timeout: 10_000 });
}
const text = (page, id) => page.locator(`[data-message-id="${id}"] .chat-text`);

/** The three "name=value" lines are three lines, and each block stands where the rhythm puts it. */
async function aMessageKeepsItsLinesAndItsSpacing({ page, url }) {
  await open(page, url);
  for (const side of SIDES) {
    const at = await text(page, `reported-${side}`).evaluate((root) => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      const p = root.querySelector('p');
      return { root: box(root), h1: box(root.querySelector('h1')), h2: box(root.querySelector('h2')), p: box(p), tops: [...p.querySelectorAll('strong')].map((s) => s.getBoundingClientRect().top), line: parseFloat(getComputedStyle(p).lineHeight) };
    });
    assert.equal(at.tops.length, 3);
    // A line holding a link is taller on a phone (24px), so the lines are at least one line apart and never two.
    const steps = [at.tops[1] - at.tops[0], at.tops[2] - at.tops[1]];
    assert.ok(steps.every((step) => step >= at.line - 1 && step <= 24 + 1), `${side}: the three lines stand ${steps.join(' and ')}px apart, a line is ${at.line}px`);
    assert.ok(near(at.h1.top, at.root.top) && near(at.p.bottom, at.root.bottom), `${side}: air above the first block or below the last`);
    assert.ok(near(at.h2.top - at.h1.bottom, 4), `${side}: ${at.h2.top - at.h1.bottom}px between the two headings`);
    assert.ok(near(at.p.top - at.h2.bottom, 4), `${side}: ${at.p.top - at.h2.bottom}px between a heading and its text`);
    const blocks = await text(page, `blocks-${side}`).evaluate((root) => {
      const shown = [...root.children].map((el) => ({ tag: el.tagName, r: el.getBoundingClientRect() }));
      return shown.slice(1).map((b, i) => ({ over: shown[i].tag, tag: b.tag, gap: b.r.top - shown[i].r.bottom }));
    });
    for (const { over, tag, gap } of blocks) {
      const wanted = /^H\d/.test(over) ? 4 : /^H\d/.test(tag) ? 12 : 8;
      assert.ok(near(gap, wanted), `${side}: ${gap}px between ${over} and ${tag}, ${wanted}px expected`);
    }
  }
}

async function noAddressWidensABubble({ page, url, viewport }) {
  await open(page, url);
  for (const name of ['long', 'longmd', 'blocks', 'plain']) for (const side of SIDES) {
    const row = page.locator(`[data-message-id="${name}-${side}"]`);
    const bubble = await row.getByTestId('message-bubble').boundingBox();
    assert.ok(bubble.x >= 0 && bubble.x + bubble.width <= viewport.width, `${name}-${side} spans ${bubble.x} to ${bubble.x + bubble.width}`);
    assert.ok(bubble.width <= viewport.width * 0.8, `${name}-${side} is ${bubble.width}px wide`);
    const out = await row.getByTestId('message-bubble').evaluate((b) => [...b.querySelectorAll('.chat-text, .chat-text > *, .chat-text a')].filter((el) => !el.closest('table') && el.getBoundingClientRect().right > b.getBoundingClientRect().right + 0.5).map((el) => el.tagName));
    assert.deepEqual(out, [], `${name}-${side}: ${out.join()} leave the bubble`);
  }
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(sideways <= 0, `the page scrolls sideways by ${sideways}px`);
  // The column of a table is not squeezed to a letter: its words are whole, and it scrolls instead.
  const word = await text(page, 'blocks-peer').locator('td').last().evaluate((td) => { const r = document.createRange(); r.setStart(td.firstChild, 0); r.setEnd(td.firstChild, 3); return r.getClientRects().length; });
  assert.equal(word, 1, 'a word in a table is broken');
}

async function aLinkCanBeToldApartAndPressed({ page, url }) {
  await open(page, url);
  for (const id of ['reported-peer', 'reported-own', 'plain-peer', 'plain-own']) {
    const link = text(page, id).getByRole('link').first();
    await link.scrollIntoViewIfNeeded();
    assert.match(await link.evaluate((a) => getComputedStyle(a).textDecorationLine), /underline/, `${id}: the link is not underlined`);
    const reach = await link.evaluate((a) => {
      const r = a.getBoundingClientRect();
      const hits = (dy) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2 + dy)?.closest('a') === a;
      let up = 0; let down = 0;
      while (hits(-up - 1)) up += 1;
      while (hits(down + 1)) down += 1;
      return up + down + 1;
    });
    assert.ok(reach >= 24, `${id}: the link can be pressed over ${reach}px, 24 needed`);
  }
}

/** Every link, word and mark in both bubbles and the preview, as axe measures them. */
async function formattedTextIsReadable({ page, url }) {
  for (const [scenario, part] of [['chat-links', '.chat-text'], ['chat-links-preview', '[data-testid="markdown-preview"]']]) {
    await page.goto(url(scenario));
    await page.locator(part).first().waitFor({ state: 'visible', timeout: 10_000 });
    await settled(page);
    const { violations, passes } = await new AxeBuilder({ page }).include(part).disableRules(['region', 'landmark-one-main', 'page-has-heading-one', 'heading-order']).analyze();
    const failures = violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}: ${n.any[0]?.message ?? ''}`));
    assert.deepEqual(failures, [], `${scenario}: ${failures.join(' | ')}`);
    // Measured, not merely unreported: axe says nothing of a link it could not judge. Both bubble colours carry this one.
    const measured = passes.filter((p) => p.id === 'color-contrast').flatMap((p) => p.nodes).filter((n) => n.html.startsWith('<a href="https://example.com/"'));
    assert.equal(measured.length, scenario === 'chat-links' ? 2 : 1, `${scenario}: axe measured the contrast of ${measured.length} of the reported message's links`);
  }
}

async function aLinkOpensATabThatCannotReachBack({ page, url }) {
  await page.context().route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>there</title>' }));
  await open(page, url);
  const before = page.url();
  const [tab] = await Promise.all([page.context().waitForEvent('page', { timeout: 10_000 }), text(page, 'reported-peer').getByRole('link').click()]);
  await tab.waitForLoadState();
  assert.equal(tab.url(), 'https://example.com/');
  assert.deepEqual(await tab.evaluate(() => [window.opener, document.referrer]), [null, '']);
  assert.equal(page.url(), before, 'the app itself navigated');
  await tab.close();
  await page.context().unroute('https://example.com/**');
}

export const CHAT_LINK_CHECKS = { aMessageKeepsItsLinesAndItsSpacing, noAddressWidensABubble, aLinkCanBeToldApartAndPressed, formattedTextIsReadable, aLinkOpensATabThatCannotReachBack };
