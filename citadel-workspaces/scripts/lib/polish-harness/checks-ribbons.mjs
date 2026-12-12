import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

const TABS = ['home', 'insert', 'layout'];
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** The ribbon's own floor (the brief's 44px), above WCAG 2.2's 24. */
const MIN_TARGET = 44;

async function openRibbon(page, url, scenario) {
  await page.goto(url(scenario));
  await page.getByTestId('docs-ribbon').waitFor({ state: 'visible' });
  await settled(page);
}

async function showTab(page, tab) {
  // On a phone the tabs are under the one row's More.
  const more = page.getByTestId('docs-ribbon-more');
  if (await more.count() > 0 && await more.getAttribute('aria-expanded') !== 'true') await more.click();
  await page.getByTestId(`docs-ribbon-tab-${tab}`).click();
  await page.getByTestId(`ribbon-${tab}-toolbar`).waitFor({ state: 'visible' });
  await settled(page);
}

async function axeViolations(page, include) {
  const { violations } = await new AxeBuilder({ page }).include(include).withTags(WCAG).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`));
}

/** axe (WCAG 2.2 AA, contrast included) over each tab, settled, and over each collapsed group's popover. */
const eachTabPassesAxe = (scenario) => async ({ page, url }) => {
  await openRibbon(page, url, scenario);
  for (const tab of TABS) {
    await showTab(page, tab);
    const found = await axeViolations(page, '[data-testid="docs-ribbon"]');
    assert.equal(found.length, 0, `${tab}: ${found.slice(0, 5).join(' | ')}`);
    // A refused opener (Size before the section is known) opens nothing, by design.
    const groups = page.locator(`[data-testid="ribbon-${tab}-toolbar"] [data-testid$="-open"]:not([aria-disabled="true"])`);
    for (let i = 0; i < await groups.count(); i += 1) {
      const opener = await groups.nth(i).getAttribute('data-testid');
      await groups.nth(i).click();
      // A popover's content is a dialog; tooltips share its wrapper, so the wrapper alone is not it.
      const popover = page.locator('[data-radix-popper-content-wrapper] [role="dialog"]');
      await popover.waitFor({ state: 'visible', timeout: 3000 }).catch(() => assert.fail(`${opener} opened no popover`));
      await settled(page);
      const inside = await axeViolations(page, '[data-radix-popper-content-wrapper]:has([role="dialog"])');
      assert.equal(inside.length, 0, `${tab} ${opener}: ${inside.slice(0, 5).join(' | ')}`);
      // The focused control's tooltip is the top layer, so the first Escape closes it, the second the popover.
      for (let presses = 0; presses < 2 && await popover.count() > 0; presses += 1) {
        await page.keyboard.press('Escape');
        await settled(page);
      }
      await popover.waitFor({ state: 'detached', timeout: 3000 }).catch(() => assert.fail(`Escape left ${opener}'s popover open`));
    }
  }
};

/** Every control on every tab is a 44px target inside the viewport, and the page never scrolls sideways. */
async function ribbonTargetsAndWidth({ page, url, viewport }) {
  await openRibbon(page, url, 'docs-ribbon');
  for (const tab of TABS) {
    await showTab(page, tab);
    const small = await page.evaluate((min) => [...document.querySelectorAll('[data-testid="docs-ribbon"] [data-roving-item], [data-testid="docs-ribbon"] [role="tab"]')]
      .map((el) => ({ el: el.type === 'color' ? el.parentElement : el, id: el.dataset.testid ?? el.textContent }))
      .map(({ el, id }) => ({ id, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < min || r.height < min))
      .map(({ id, r }) => `${id} ${Math.round(r.width)}x${Math.round(r.height)}`), MIN_TARGET);
    assert.equal(small.length, 0, `${tab}: ${small.slice(0, 6).join(' | ')}`);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= viewport.width, `${tab}: the page is ${width}px wide in a ${viewport.width}px viewport`);
    // The page may clip what overflows (overflow-x hidden), so the controls' own boxes are measured too.
    const outside = await page.evaluate((w) => [...document.querySelectorAll('[data-testid="docs-ribbon"] [data-roving-item]')]
      .map((el) => ({ id: el.dataset.testid, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.left < 0 || r.right > w))
      .map(({ id, r }) => `${id} ${Math.round(r.left)}..${Math.round(r.right)}`), viewport.width);
    assert.equal(outside.length, 0, `${tab}: controls past the ${viewport.width}px viewport: ${outside.slice(0, 4).join(' | ')}`);
  }
}

async function assertPopoversOnScreen(page, viewport, what) {
  const boxes = await page.locator('[data-radix-popper-content-wrapper]:has([role="dialog"])').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
  assert.ok(boxes.length > 0, `${what} opened no popover`);
  for (const b of boxes) assert.ok(b.x >= 0 && b.x + b.width <= viewport.width, `${what}: a popover ${JSON.stringify(b)} leaves the ${viewport.width}px viewport`);
}

/** The table grid and the page-size menu (the widest of Page Setup's) stay inside a phone's width. */
async function popoversStayOnScreen({ page, url, viewport }) {
  await openRibbon(page, url, 'docs-ribbon');
  await showTab(page, 'insert');
  await page.getByTestId('ribbon-insert-table').click();
  await page.getByTestId('ribbon-table-cell-7-7').waitFor({ state: 'visible' });
  await settled(page);
  await assertPopoversOnScreen(page, viewport, 'the table grid');
  await page.keyboard.press('Escape');
  await openRibbon(page, url, 'docs-ribbon');
  await showTab(page, 'layout');
  // At phone width Page Setup is collapsed into one button whose popover holds the menus.
  const group = page.getByTestId('ribbon-page-setup-open');
  if (await group.isVisible()) await group.click();
  await page.getByTestId('ribbon-page-size-open').click();
  await page.getByTestId('ribbon-page-size-a5').waitFor({ state: 'visible' });
  await settled(page);
  await assertPopoversOnScreen(page, viewport, 'the page-size menu');
}

/** A long refusal in the status line never pushes the toolbar down (on a phone the line sits under it). */
async function statusNeverMovesTheToolbar({ page, url }) {
  await openRibbon(page, url, 'docs-ribbon-refusing');
  // Undo's toolbar: Home's, or on a phone the one row.
  const toolbar = page.getByTestId('ribbon-undo').locator('xpath=ancestor::*[@role="toolbar"][1]');
  const before = await toolbar.evaluate((el) => el.getBoundingClientRect().top);
  await page.getByTestId('ribbon-undo').focus();
  // Undo is a command at every width (in Home, or the phone's row); this one is refused.
  await page.getByTestId('ribbon-undo').click();
  const status = page.getByTestId('docs-ribbon-status');
  await status.filter({ hasText: 'Could not undo.' }).waitFor({ state: 'visible', timeout: 3000 });
  await page.keyboard.press('Escape');
  await settled(page);
  const after = await toolbar.evaluate((el) => el.getBoundingClientRect().top);
  assert.equal(after, before, `the refusal moved the toolbar from ${before} to ${after}`);
  const clipped = await status.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  assert.ok(!clipped, 'the status line clips the refusal');
}

/** Why a control is refused, wherever it is read (the status line a tap writes, the tooltip), fits the viewport whole. */
async function reasonsFitTheScreen({ page, url, viewport }) {
  await openRibbon(page, url, 'docs-ribbon-unknown');
  await showTab(page, 'layout');
  const group = page.getByTestId('ribbon-page-setup-open');
  if (await group.isVisible()) await group.click();
  const size = page.getByTestId('ribbon-page-size-open');
  await size.waitFor({ state: 'visible' });
  await settled(page);
  // A tap on a refused control. Playwright will not click an aria-disabled element, a finger will:
  // press where it is drawn, after checking it is what is there (what a forced click would skip).
  const centre = await size.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
  });
  assert.ok(centre.hit, 'something covers the Size control, so a tap would not reach it');
  await page.mouse.click(centre.x, centre.y);
  const status = page.getByTestId('docs-ribbon-status');
  await status.filter({ hasText: 'The page’s setup shows once you click or type in the document.' }).waitFor({ state: 'visible', timeout: 3000 });
  const line = await status.evaluate((el) => ({ clipped: el.scrollWidth > el.clientWidth + 1, ...el.getBoundingClientRect().toJSON() }));
  assert.ok(!line.clipped && line.x >= 0 && line.x + line.width <= viewport.width, `the status line clips its reason: ${JSON.stringify(line)}`);
  await size.hover();
  const tip = page.locator('[role="tooltip"]').first();
  await tip.waitFor({ state: 'attached', timeout: 3000 });
  await settled(page);
  // The role=tooltip node is Radix's hidden copy for assistive tech; its parent is the tip people see.
  const box = await tip.evaluate((el) => el.parentElement.getBoundingClientRect().toJSON());
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `the tooltip ${JSON.stringify(box)} leaves the ${viewport.width}px viewport`);
}

/** A graphic that says a control's state must be seen: 3:1 against what it is drawn on (WCAG 1.4.11). */
const MIN_GLYPH = 3;

/**
 * A pressed control (Bold while the caret is in bold) shows it with a tinted fill and its glyph in
 * the accent colour. The glyph was the fill colour itself: on a dark page it was 2.7:1 against its
 * own tint, the faintest thing in the ribbon exactly where it says what is on. Read off the pixels,
 * in Chromium (Playwright's WebKit does not paint what Safari shows): the strongest pixel of the
 * button against its fill.
 */
async function aPressedControlIsSeen({ page, url }) {
  if (page.context().browser().browserType().name() !== 'chromium') return;
  await openRibbon(page, url, 'docs-ribbon');
  const pressed = page.locator('[data-testid="docs-ribbon"] [aria-pressed="true"]').first();
  await pressed.waitFor({ state: 'visible' });
  const shot = await page.screenshot({ clip: await pressed.boundingBox() });
  const ratio = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const lum = (r, g, b) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    // The fill, a few pixels in from the corner (inside the rounding); the glyph is the pixel furthest from it.
    const at = 4 * (Math.round(canvas.height / 2) * canvas.width + 4);
    const fill = lum(data[at], data[at + 1], data[at + 2]);
    let best = 1;
    for (let i = 0; i < data.length; i += 4) { const l = lum(data[i], data[i + 1], data[i + 2]); best = Math.max(best, (Math.max(l, fill) + 0.05) / (Math.min(l, fill) + 0.05)); }
    return best;
  }, shot.toString('base64'));
  assert.ok(ratio >= MIN_GLYPH, `the pressed ${await pressed.getAttribute('aria-label')}'s glyph is ${ratio.toFixed(2)}:1 against its fill, under ${MIN_GLYPH}:1`);
}

export const RIBBON_CHECKS = {
  ribbonPassesAxe: eachTabPassesAxe('docs-ribbon'),
  ribbonPassesAxeWithAnUnknownCaret: eachTabPassesAxe('docs-ribbon-unknown'),
  ribbonTargetsAndWidth,
  popoversStayOnScreen,
  statusNeverMovesTheToolbar,
  aPressedControlIsSeen,
  reasonsFitTheScreen,
};
