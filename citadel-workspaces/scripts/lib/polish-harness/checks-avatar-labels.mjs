import { strict as assert } from 'node:assert';

/**
 * Every label in an AvatarGroup is read whole: the circle drawn over its left edge, ring included, hides
 * none of its ink, and its own ring cuts none off. Ink, not the text's box: a glyph's box has blank sides.
 *
 * Owner, 2026-12: at the top bar's size the circle before it covered the left arm of the "+" in "+36",
 * and the "M" of "MB" touched the ring. Run by check:ui-sweep, light and dark, in the machine's own
 * font and in the widest common fallback: on Linux a "W" ran into its ring in a group that fitted on a Mac.
 */

/** A "+N" keeps this much from the circle before it; a face's letters may come up to it and not under. */
const COUNT_CLEARANCE_PX = 1;
/** Type smaller than this does not read; a longer count is capped instead (avatar-group-layout.ts). Below
 *  the 9px the app's own font gives, because a machine without it (CI) may draw a wider one. */
const MIN_LABEL_PX = 7.5;
/** A bold "W" in em: Verdana 1.13, DejaVu Sans 1.10, the app's own font 0.95. The wide case must really be wide. */
const WIDE_W_EM = 1.08;

/** In the page: each circle after the first, with its label's painted box and the circle before it. */
function measureLabels() {
  const SCALE = 16;
  /** The text's ink, as offsets from its origin on the baseline, read back from painted pixels. */
  const inkOf = (text, style) => {
    const canvas = document.createElement('canvas');
    canvas.width = 60 * SCALE; canvas.height = 40 * SCALE;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.font = `${style.fontWeight} ${parseFloat(style.fontSize) * SCALE}px ${style.fontFamily}`;
    const [x0, y0] = [8 * SCALE, 28 * SCALE];
    c.fillText(text, x0, y0);
    const { data, width, height } = c.getImageData(0, 0, canvas.width, canvas.height);
    const ink = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 64) continue;
      ink.left = Math.min(ink.left, x); ink.right = Math.max(ink.right, x + 1); ink.top = Math.min(ink.top, y); ink.bottom = Math.max(ink.bottom, y + 1);
    }
    return { advance: c.measureText(text).width / SCALE, left: (ink.left - x0) / SCALE, right: (ink.right - x0) / SCALE, top: (ink.top - y0) / SCALE, bottom: (ink.bottom - y0) / SCALE };
  };
  const circleOf = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width / 2 }; };
  return [...document.querySelectorAll('[data-testid="avatar-labels"] [data-case]')].flatMap((row) => {
    const circles = [...row.querySelectorAll('[data-testid="avatar-group-face"], [data-testid="avatar-group-overflow"]')];
    return circles.map((el, i) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode();
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const style = getComputedStyle(node.parentElement);
      // The baseline: where an empty inline-block beside the text sits.
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:0';
      node.parentElement.append(probe);
      const baseline = probe.getBoundingClientRect().bottom;
      probe.remove();
      const ink = inkOf(node.data, style);
      return {
        where: `${row.dataset.case} "${node.data}"`, isCount: el.dataset.testid === 'avatar-group-overflow', fontPx: parseFloat(style.fontSize),
        // Glyphs the browser rounded to whole pixels push the last one right of where the canvas has it.
        ink: { left: box.left + ink.left, right: box.left + ink.right + Math.max(0, box.width - ink.advance), top: baseline + ink.top, bottom: baseline + ink.bottom },
        own: circleOf(el), before: i === 0 ? null : circleOf(circles[i - 1]), ring: parseFloat(getComputedStyle(el.querySelector('[data-avatar]') ?? el).borderLeftWidth),
      };
    });
  });
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** How far a rectangle is from a circle's edge; negative inside it. */
const gapToCircle = (rect, { x, y, r }) => Math.hypot(x - clamp(x, rect.left, rect.right), y - clamp(y, rect.top, rect.bottom)) - r;
/** How far a rectangle's farthest corner is inside a circle; negative when it sticks out. */
const roomInCircle = (rect, { x, y }, r) => r - Math.max(...[rect.left, rect.right].flatMap((cx) => [rect.top, rect.bottom].map((cy) => Math.hypot(cx - x, cy - y))));

const labelsAreWhole = (scenario) => async ({ page, url }) => {
  await page.goto(url(scenario));
  await page.getByTestId('avatar-labels').waitFor({ state: 'visible' });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const labels = await page.evaluate(measureLabels);
  // 3 sizes: five faces twice, then four faces and a count three times.
  assert.equal(labels.length, 75, `measured ${labels.length} labels, not 75`);
  assert.equal(labels.filter((l) => l.isCount).length, 9, 'the scenario does not draw its nine counts');
  const problems = [];
  for (const l of labels) {
    if (!Number.isFinite(l.ink.left)) { problems.push(`${l.where}: no ink was measured`); continue; }
    const need = l.isCount ? COUNT_CLEARANCE_PX : 0;
    const gap = l.before === null ? Infinity : gapToCircle(l.ink, l.before);
    if (gap < need) problems.push(`${l.where}: ${gap.toFixed(2)}px from the circle before it (needs ${need})`);
    const room = roomInCircle(l.ink, l.own, l.own.r - l.ring);
    if (room < 0) problems.push(`${l.where}: runs ${(-room).toFixed(2)}px into its own ring`);
    if (l.fontPx < MIN_LABEL_PX) problems.push(`${l.where}: ${l.fontPx}px type, under ${MIN_LABEL_PX}`);
  }
  assert.deepEqual(problems, [], `labels are covered, cut or too small:\n          ${problems.join('\n          ')}`);
};

/** The same, in a font as wide as any a system falls back to. */
async function avatarLabelsAreWholeInAWideFont(context) {
  await context.page.goto(context.url('avatar-labels-wide'));
  const em = await context.page.getByTestId('avatar-labels').evaluate((el) => {
    const c = document.createElement('canvas').getContext('2d');
    c.font = `600 100px ${getComputedStyle(el).fontFamily}`;
    return c.measureText('W').width / 100;
  });
  assert.ok(em >= WIDE_W_EM, `the wide case is not drawn in a wide font: a "W" is ${em.toFixed(2)}em (needs ${WIDE_W_EM})`);
  await labelsAreWhole('avatar-labels-wide')(context);
}

export const AVATAR_LABEL_CHECKS = { avatarLabelsAreWhole: labelsAreWhole('avatar-labels'), avatarLabelsAreWholeInAWideFont };
