import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { paintedParts } from './painted-parts.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';
import { START_BAR_USE_CHECKS } from './checks-start-bars-use.mjs';
import { START_BAR_CHOICE_CHECKS } from './checks-start-bars-choice.mjs';
import { START_BAR_MOVE_CHECKS } from './checks-start-bars-moves.mjs';
import { START_BAR_EDGE_CHECKS } from './checks-start-bars-edges.mjs';
import { START_BAR_SUNK_CHECKS } from './checks-start-bars-sunk.mjs';
import { START_BAR_PICTURE_CHECKS } from './checks-start-bars-pictures.mjs';

/**
 * The start bars, in a real browser: every bar in every look (a person chooses the two apart), at
 * 320, 390, 768, 1280 and 2576 wide, at its fullest: nothing outside the bar, nothing on anything
 * else, no window lost, 44px on a phone and under a finger; and every word at 4.5:1, every icon,
 * light and outline at 3:1, against the pixels painted under them. How a bar is used (keys, the
 * names of windows, a call) is checks-start-bars-use.mjs; the dialog, what is kept and a phone's row are -choice.mjs.
 */
const phoneOf = (viewport) => viewport.width < 768;

const WIDTHS = { wide: [768, 1280, 2576], phone: [320, 390] };
const measure = () => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
  const bar = document.querySelector('.sb');
  const shown = (el) => el.getBoundingClientRect().width > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const held = [...bar.querySelectorAll('button, .sb-vpn, time, label')].filter(shown).map((el) => ({ what: el.getAttribute('aria-label') ?? el.dataset.testid ?? el.textContent.trim(), pressed: el.matches('button, label'), ...box(el) }));
  const number = (selector) => [...bar.querySelectorAll(selector)].filter(shown).reduce((sum, el) => sum + Number(el.textContent.replace('+', '')), 0);
  return {
    page: document.documentElement.scrollWidth, inner: window.innerWidth, bar: box(bar), held,
    // Every window is in the bar: one by one, as a number on its app's box, or behind "+n"; on a phone the one chip says how many.
    windows: bar.dataset.phone === 'true' ? number('[data-testid="desk-windows"] .sb-count') : bar.querySelectorAll('[data-testid^="desk-task-"]:not([data-testid="desk-task-more"])').length + number('[data-testid^="desk-stack-"] .sb-count, [data-testid="desk-task-more"] .sb-count'),
    suspended: bar.querySelectorAll('[data-testid="desk-suspended"]').length + number('[data-testid="desk-suspended-more"]'),
    has: Object.fromEntries(['desk-start', 'desk-search', 'desk-org-button', 'desk-call', 'desk-vpn', 'desk-clock', 'desk-tidy'].map((id) => [id, bar.querySelector(`[data-testid="${id}"]`) !== null])),
  };
};

/** The fullest a bar gets (fourteen windows, five desktops, six suspended, a call, the VPN reconnecting) at every width. */
async function aFullBarFitsAtEveryWidth({ page, url, viewport }) {
  for (const width of phoneOf(viewport) ? WIDTHS.phone : WIDTHS.wide) {
    await page.setViewportSize({ width, height: viewport.height });
    await page.goto(url('bar-full', '&call&vpn=reconnecting'));
    await page.locator('.sb').waitFor();
    await settled(page);
    const m = await page.evaluate(measure);
    const at = `at ${width}px`;
    assert.ok(m.page <= m.inner, `${at} the page is ${m.page}px wide`);
    assert.ok(m.bar.x >= 0 && m.bar.right <= m.inner + 0.5, `${at} the bar leaves the screen: ${JSON.stringify(m.bar)}`);
    for (const one of m.held) assert.ok(one.x >= m.bar.x - 0.5 && one.right <= m.bar.right + 0.5 && one.y >= m.bar.y - 0.5 && one.bottom <= m.bar.bottom + 0.5, `${at} "${one.what}" leaves the bar: ${JSON.stringify(one)} in ${JSON.stringify(m.bar)}`);
    const inOrder = [...m.held].sort((a, b) => a.x - b.x);
    for (let i = 1; i < inOrder.length; i += 1) assert.ok(inOrder[i].x >= inOrder[i - 1].right - 0.5, `${at} "${inOrder[i].what}" lies on "${inOrder[i - 1].what}"`);
    const least = phoneOf(viewport) ? 44 : 24;
    for (const one of m.held.filter((h) => h.pressed)) assert.ok(one.w >= least && one.h >= least, `${at} "${one.what}" is ${one.w}x${one.h}`);
    assert.equal(m.windows, 14, `${at} the bar stands for ${m.windows} of 14 windows`);
    assert.equal(m.suspended, 6, `${at} the bar stands for ${m.suspended} of 6 suspended apps`);
    const must = phoneOf(viewport) ? ['desk-start', 'desk-search', 'desk-org-button', 'desk-call'] : ['desk-start', 'desk-search', 'desk-org-button', 'desk-call', 'desk-vpn', 'desk-clock'];
    assert.deepEqual(must.filter((id) => !m.has[id]), [], `${at} the bar has lost something`);
  }
}
aFullBarFitsAtEveryWidth.colourBlind = true;

/** Under a finger from md up (a tablet, a touch laptop): every control takes a press over 44px, wherever in those 44px it lands. */
async function aFingerHasFortyFourPixels({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const context = await newParityContext(page.context().browser(), { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const tablet = await context.newPage();
    await tablet.goto(url('bar-full', '&call&vpn=on&vpnOpens'));
    await tablet.locator('.sb').waitFor();
    await settled(tablet);
    assert.ok(await tablet.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the page is not under a finger, so nothing was measured');
    const missed = await tablet.evaluate(() => [...document.querySelectorAll('.sb button')].filter((el) => !el.disabled && el.getBoundingClientRect().width > 0).flatMap((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      // On the control itself: the bar around it takes a press too, and does nothing with it.
      const lands = ([x, y]) => el.contains(document.elementFromPoint(x, y));
      const ok = r.width >= 44 && [[cx, cy - 21], [cx, cy + 21], [cx - 21, cy], [cx + 21, cy]].every(lands);
      return ok ? [] : [`${el.getAttribute('aria-label') ?? el.textContent}: ${r.width}x${r.height}`];
    }));
    assert.deepEqual(missed, [], 'a control is not a finger wide, or a press within 44px of it lands elsewhere');
    const m = await tablet.evaluate(measure);
    assert.ok(m.page <= m.inner && m.held.every((one) => one.right <= m.bar.right + 0.5), 'under a finger the bar is wider than its room');
    assert.equal(m.windows, 14);
  } finally {
    await context.close();
  }
}
aFingerHasFortyFourPixels.colourBlind = true;

/** What must be told from what it stands on at 3:1: icons, the lights under windows, the dots, the desktops' outlines, the call. */
const SHAPES = [
  { name: 'an icon', selector: 'svg:not(.desk-glyph svg, .desk-mark svg, .desk-brand svg, .desk-zz-box svg, .desk-file svg)', paint: 'ink' },
  { name: 'the call\'s bars', selector: '.sb-wave s', paint: 'ink' },
  { name: 'a window\'s light', selector: '.sb-light s', paint: 'fill' },
  { name: 'the dot of a window that asks', selector: '.sb-dot > b', paint: 'fill' },
  { name: 'the VPN\'s dot', selector: '.sb-vpn-on', paint: 'fill' },
  { name: 'the call', selector: '.sb-call', paint: 'fill' },
  { name: 'the desktop you are on', selector: '.sb-desk[aria-current="true"] > i, .sb-org > i', paint: 'fill' },
  { name: 'another desktop\'s outline', selector: '.sb-desk:not([aria-current="true"]) > i', paint: 'ring' },
];
/** An app's own picture (its icon, or its initials on a plate): the app's, not the bar's, and dimmed on purpose where its window is put away. */
const APP_PICTURES = '.desk-glyph, .desk-mark, .desk-file, .desk-zz-box, .desk-brand';
/** What a bar is told, one address each: a call with the VPN on, the VPN reconnecting, the VPN blocked (a phone shows a call or the VPN, so the VPN on its own too). */
const TOLD = ['&call&vpn=on', '&vpn=reconnecting', '&vpn=blocked', '&vpn=on'];

async function everyWordAndShapeReadsAsPainted({ page, url, viewport }) {
  for (const told of TOLD.slice(0, phoneOf(viewport) ? 4 : 3)) {
    // On a phone a window that asks shows its sheet over everything, so the day there has none that does.
    await page.goto(url(phoneOf(viewport) ? 'bar-day-quiet' : 'bar-day', told));
    await page.locator('.sb').waitFor();
    await settled(page);
    const { texts, shapes } = await paintedParts(page, '.sb', SHAPES, APP_PICTURES);
    // The least any bar writes: the time, the day, a call's time or the VPN's word, the desktops' numbers, the name of the window in front.
    assert.ok(texts.length >= (phoneOf(viewport) ? 2 : 6), `${told}: only ${texts.length} pieces of text were measured`);
    assert.ok(shapes.length >= (phoneOf(viewport) ? 4 : 12), `${told}: only ${shapes.length} shapes were measured`);
    const low = [...texts.filter((t) => t.ratio < (t.large ? 3 : 4.5)).map((t) => `"${t.name}" ${t.ratio.toFixed(2)}:1`), ...shapes.filter((s) => s.ratio < 3).map((s) => `${s.name} ${s.ratio.toFixed(2)}:1`)];
    assert.deepEqual(low, [], `${told}: what does not read against what is painted under it`);
  }
}

export const START_BAR_CHECKS = { ...forEveryStyle({ aFullBarFitsAtEveryWidth, aFingerHasFortyFourPixels, everyWordAndShapeReadsAsPainted }), ...START_BAR_USE_CHECKS, ...START_BAR_MOVE_CHECKS, ...START_BAR_EDGE_CHECKS, ...START_BAR_SUNK_CHECKS, ...START_BAR_PICTURE_CHECKS, ...START_BAR_CHOICE_CHECKS };
