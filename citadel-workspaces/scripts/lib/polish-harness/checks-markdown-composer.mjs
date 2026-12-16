/**
 * The direct chat's composer in Markdown, measured with long text in it and the box focused, at a wide
 * desktop (1440px, and the run's own desktop width) and a phone: the formatting bar is the top row of
 * the message box (same left and right edges), the box's one focus ring stands clear of "+" and Send,
 * the "who can read it" line clears both buttons, and the text never runs under the box's scrollbar.
 * The owner's report (2026-12-15): a double ring touching both buttons, a bar floating 50px above the
 * box, text under the scrollbar and the caption pressed against the buttons.
 */
import assert from 'node:assert/strict';
import { smallTargets } from './mobile-fit-probe.mjs';

const TAP = 44;
const EDGE = 1;
const MIN_GAP = 8;
/** An overlay scrollbar (macOS, iOS) draws inside the padding box: an 11px thumb with its inset; this much is kept clear of text. */
const SCROLLBAR_CLEARANCE = 14;
const LONG = Array.from({ length: 14 }, (_, i) => `Line ${i}: without "mut" the function could not mutate, and the change propagates up the tree.`).join('\n');

async function openMarkdown(page, url) {
  await page.goto(url('app-dm'));
  const box = page.locator('[data-testid="chat-composer"] textarea');
  await box.waitFor({ state: 'visible' });
  await page.getByTestId('composer-add').click();
  await page.getByTestId('message-type-markdown').click();
  await page.getByRole('button', { name: 'Heading 1' }).waitFor({ state: 'visible' });
  await box.fill(LONG);
  await box.focus();
  await page.evaluate(async () => {
    for (let i = 0; i < 60 && !document.getAnimations().every((a) => a.playState !== 'running'); i += 1) await new Promise((r) => setTimeout(r, 50));
  });
}

/** Every box the assertions need, read in one frame. */
const measure = (page) => page.evaluate(() => {
  const composer = document.querySelector('[data-testid="chat-composer"]');
  const r = (el) => el.getBoundingClientRect().toJSON();
  const ta = composer.querySelector('textarea');
  // The row the formatting buttons stand in, found by one of them, whatever element draws it.
  const toolbar = composer.querySelector('button[aria-label="Heading 1"]')?.parentElement ?? null;
  const cs = getComputedStyle(ta);
  const px = (v) => parseFloat(v) || 0;
  // The painted ring: box-shadow and outline of whichever element draws the focus around the text. Transparent
  // ones paint nothing (Tailwind's outline-none is a 2px transparent outline), so they are not rings.
  const painted = (colour) => !/^transparent$|rgba\([^)]*,\s*0\)$/.test(colour.trim());
  const ringOf = (el) => {
    const s = getComputedStyle(el);
    const shadows = s.boxShadow === 'none' ? [] : [...s.boxShadow.matchAll(/(rgba?\([^)]*\)|transparent) (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px/g)]
      .filter((m) => painted(m[1])).map((m) => px(m[5]) + Math.abs(px(m[2])));
    const outline = s.outlineStyle !== 'none' && painted(s.outlineColor) ? px(s.outlineWidth) + px(s.outlineOffset) : 0;
    return Math.max(0, outline, ...shadows);
  };
  const ringed = [ta, ...(() => { const out = []; for (let el = ta.parentElement; el && el !== composer; el = el.parentElement) out.push(el); return out; })()];
  const ringed2 = ringed.map((el) => ({ el, ring: ringOf(el) })).filter((x) => x.ring > 0);
  const frame = ringed2.length > 0 ? ringed2[ringed2.length - 1] : { el: ta, ring: 0 };
  const fr = r(frame.el);
  const scrollbar = ta.offsetWidth - ta.clientWidth - px(cs.borderLeftWidth) - px(cs.borderRightWidth);
  const taRect = r(ta);
  return {
    ringCount: ringed2.length,
    outer: { left: fr.left - frame.ring, right: fr.right + frame.ring, top: fr.top - frame.ring, bottom: fr.bottom + frame.ring },
    frame: fr,
    textarea: taRect,
    toolbar: toolbar === null ? null : r(toolbar),
    add: r(composer.querySelector('[data-testid="composer-add"]')),
    send: r(composer.querySelector('[data-testid="chat-send"]')),
    caption: r(composer.querySelector('[data-testid="attach-destination"]')),
    overflows: ta.scrollHeight > ta.clientHeight + 1,
    // Padding alone: a classic scrollbar takes its own width, but an overlay one (macOS, iOS) is drawn over
    // the padding, so only the padding keeps text from under it whichever kind the device draws.
    textClearance: px(cs.paddingRight),
    scrollbar,
  };
});

async function check(page, viewport) {
  const m = await measure(page);
  const at = `${viewport.width}px`;
  assert.ok(m.toolbar !== null, `${at}: no formatting bar in the composer`);
  assert.ok(Math.abs(m.toolbar.left - m.frame.left) <= EDGE + 1 && Math.abs(m.toolbar.right - m.frame.right) <= EDGE + 1,
    `${at}: the formatting bar (${m.toolbar.left}..${m.toolbar.right}) is not the message box's top row (${m.frame.left}..${m.frame.right})`);
  assert.ok(Math.abs(m.toolbar.left - m.textarea.left) <= EDGE && Math.abs(m.toolbar.right - m.textarea.right) <= EDGE,
    `${at}: bar ${m.toolbar.left}..${m.toolbar.right} and text box ${m.textarea.left}..${m.textarea.right} do not share edges`);
  assert.ok(m.toolbar.bottom <= m.textarea.top + EDGE && m.textarea.top - m.toolbar.bottom <= 2,
    `${at}: ${Math.round(m.textarea.top - m.toolbar.bottom)}px between the formatting bar and the text`);
  assert.ok(m.ringCount <= 1, `${at}: ${m.ringCount} focus rings drawn around the text`);
  const leftGap = m.outer.left - m.add.right;
  const rightGap = m.send.left - m.outer.right;
  assert.ok(leftGap >= MIN_GAP, `${at}: the focus ring is ${leftGap}px from "+"`);
  assert.ok(rightGap >= MIN_GAP, `${at}: the focus ring is ${rightGap}px from Send`);
  const lowest = Math.max(m.add.bottom, m.send.bottom, m.outer.bottom);
  assert.ok(m.caption.top - lowest >= MIN_GAP - 2, `${at}: the "who can read it" line is ${m.caption.top - lowest}px under the buttons`);
  assert.ok(m.overflows, `${at}: fourteen long lines did not reach the box's cap, so its scrollbar was not measured`);
  assert.ok(m.textClearance >= SCROLLBAR_CLEARANCE, `${at}: text runs to ${m.textClearance}px from the box's right edge (scrollbar ${m.scrollbar}px)`);
  assert.ok(m.textarea.height <= 164, `${at}: the text box grew to ${m.textarea.height}px past its cap`);
  if (viewport.width < 768) assert.deepEqual(await page.evaluate(smallTargets, ['[data-testid="chat-composer"]', TAP]), [], `${at}: composer targets a finger can hit`);
}

export async function theMarkdownComposerIsOneAlignedBox({ page, url, viewport }) {
  const widths = viewport.width >= 768 ? [1440, viewport.width] : [viewport.width];
  for (const width of widths) {
    await page.setViewportSize({ width, height: viewport.height });
    await openMarkdown(page, url);
    await check(page, { ...viewport, width });
  }
  await page.setViewportSize(viewport);
}
theMarkdownComposerIsOneAlignedBox.colourBlind = true;

export const MARKDOWN_COMPOSER_CHECKS = { theMarkdownComposerIsOneAlignedBox };
