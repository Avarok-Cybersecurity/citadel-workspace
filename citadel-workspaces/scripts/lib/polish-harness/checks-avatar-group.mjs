import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The node top bar's member group, by bounding box against its SIBLINGS, not only the viewport: a
 * viewport check passes while the group sits on the name (memory: overflow checks miss sibling
 * collisions). Run by check:mobile-fit at 390, 768 and 1280px, with a short name, a long one, a deep
 * trail; beside real tabs moved up into the bar, by checks-node-bar.mjs. And every avatar colour's initials, painted, at AA in both
 * themes (check:ui-sweep).
 */

const HIT_PX = 44;
/** One rule, its outcome per width (top-bar-room.ts, avatar-group-layout.ts). Unlisted widths assert geometry only. */
const EXPECTED_MODE = {
  'office-header': { 390: 'faces', 1280: 'faces' },
  'office-header-short': { 390: 'faces', 768: 'faces', 1280: 'faces' },
  'office-header-long': { 390: 'faces', 768: 'faces', 1280: 'faces' },
};
export const AVATAR_GROUP_SCENARIOS = Object.keys(EXPECTED_MODE);

/** Everything measured in the page, in one pass. Exported for the breadcrumbs check. */
export function measureBar() {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const q = (id) => document.querySelector(`[data-testid="${id}"]`);
  const bar = q('office-header-bar');
  const group = q('avatar-group');
  const name = q('breadcrumb-current');
  const slot = q('office-header-slot');
  const faces = group ? [...group.querySelectorAll('[data-testid="avatar-group-face"], [data-testid="avatar-group-overflow"]')] : [];
  return {
    pageScroll: document.documentElement.scrollWidth - window.innerWidth,
    barScroll: bar.scrollWidth - bar.clientWidth,
    bar: box(bar), trail: box(q('office-header-trail')), nav: box(q('hierarchy-breadcrumbs')), name: box(name),
    nameNatural: name.scrollWidth, actions: box(q('office-header-actions')),
    slot: slot && slot.getBoundingClientRect().width > 0 ? box(slot) : null,
    group: box(group), mode: group?.dataset.mode ?? 'none', label: group?.getAttribute('aria-label') ?? '',
    tag: group?.tagName.toLowerCase() ?? '', drawingHidden: group?.querySelector('[data-testid="avatar-group-drawing"]')?.getAttribute('aria-hidden') ?? '',
    faces: faces.map((el) => ({ id: el.dataset.testid, ...box(el) })), overlap: Number(group?.dataset.overlap),
  };
}

const r = (n) => Math.round(n);

/** Nothing is drawn beside the name until the bar has been measured (use-top-bar-room.ts); then two frames for the group to render. */
export async function barIsMeasured(page) {
  await page.locator('[data-testid="office-header-trail"][data-measured="true"]').waitFor({ state: 'attached', timeout: 8000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settled(page);
}

/** What must hold of a group in a bar, whatever the width: exported so the breadcrumbs check asserts it too. */
export function assertGroupBesideTheName(m, where) {
  assert.ok(m.pageScroll <= 0, `${where}: the page scrolls sideways by ${m.pageScroll}px`);
  assert.ok(m.barScroll <= 0, `${where}: the bar overflows by ${m.barScroll}px`);
  const end = m.slot ?? m.actions;
  // On a phone the trail and the group have the bar's first row to themselves, and end above the rest.
  const above = m.trail.bottom <= Math.min(end.top, m.actions.top) + 0.5;
  assert.ok(above || m.trail.right <= end.left + 0.5, `${where}: the trail [${r(m.trail.left)}, ${r(m.trail.right)}] runs under ${m.slot ? 'the tabs' : 'the actions'} at ${r(end.left)}`);
  if (m.group === null) return;
  assert.ok(m.nav.right <= m.group.left + 0.5, `${where}: the name ends at ${r(m.nav.right)}, over the group starting at ${r(m.group.left)}`);
  assert.ok(m.name.right <= m.group.left + 0.5, `${where}: the name's heading ends at ${r(m.name.right)}, over the group at ${r(m.group.left)}`);
  assert.ok(above || m.group.right <= end.left + 0.5, `${where}: the group ends at ${r(m.group.right)}, over ${m.slot ? 'the tabs' : 'the actions'} at ${r(end.left)}`);
  assert.ok(above || m.group.right <= m.actions.left + 0.5, `${where}: the group ends at ${r(m.group.right)}, over the actions at ${r(m.actions.left)}`);
  for (const f of m.faces) {
    assert.ok(f.left >= m.group.left - 0.5 && f.right <= m.group.right + 0.5 && f.top >= m.bar.top && f.bottom <= m.bar.bottom,
      `${where}: ${f.id} [${r(f.left)}, ${r(f.right)}] leaves the group [${r(m.group.left)}, ${r(m.group.right)}] or the bar`);
  }
  for (let i = 1; i < m.faces.length; i += 1) {
    const size = r(m.faces[i].width);
    const step = m.faces[i].left - m.faces[i - 1].left;
    // The token the group says it drew with (data-overlap, from AVATAR_OVERLAP_PX), so this keeps no copy of it.
    assert.ok(Number.isFinite(m.overlap) && Math.abs(step - (size - m.overlap)) <= 0.5, `${where}: faces ${i - 1} and ${i} step ${step.toFixed(1)}px, not ${size - m.overlap} (a ${size}px face overlaps by ${m.overlap})`);
  }
  assert.ok(m.group.width >= HIT_PX - 0.5 && m.group.height >= HIT_PX - 0.5, `${where}: the group's target is ${r(m.group.width)}x${r(m.group.height)}, under ${HIT_PX}px`);
  assert.equal(m.tag, 'button', `${where}: the group is a <${m.tag}>, not one button`);
  assert.equal(m.drawingHidden, 'true', `${where}: the faces are not hidden from assistive technology`);
  assert.match(m.label, /^\d+ members?: \S/, `${where}: the group's label names nobody: "${m.label}"`);
}

/** The geometry check for one scenario at whatever width the page is. */
export const groupFitsTheBar = (scenario) => async ({ page, url, viewport }) => {
  await page.goto(url(scenario));
  await barIsMeasured(page);
  const m = await page.evaluate(measureBar);
  const where = `${scenario} ${viewport.width}px`;
  assertGroupBesideTheName(m, where);
  const expected = EXPECTED_MODE[scenario][viewport.width];
  if (expected) assert.equal(m.mode, expected, `${where}: the group is drawn as '${m.mode}', expected '${expected}'`);
  if (m.group !== null) {
    // The group yields before the name goes under its reserve (top-bar-room.ts: 30% of the box, at most 160px).
    const reserve = Math.min(m.nameNatural, 160, Math.floor(m.trail.width * 0.3));
    assert.ok(m.name.width >= reserve - 1, `${where}: the name is squeezed to ${r(m.name.width)}px while the group shows (reserve ${reserve}px)`);
  }
};

/** Enter on the focused group opens the node's member list; Escape gives focus back to it. */
async function theGroupOpensTheListFromTheKeyboard({ page, url }) {
  await page.goto(url('office-header-short'));
  await barIsMeasured(page);
  const group = page.getByTestId('avatar-group');
  // Reached by Tab, as a keyboard user reaches it (the breadcrumb's ancestor comes first). WebKit, as
  // Safari, tabs only to text fields unless "Press Tab to highlight each item" is on, so there the
  // group is focused directly and the rest -- ring, Enter, Escape, focus back -- is the same.
  if (page.context().browser().browserType().name() === 'webkit') await group.focus();
  for (let i = 0; i < 10 && !(await group.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
  assert.ok(await group.evaluate((el) => el === document.activeElement), 'Tab never reaches the group');
  const ring = await group.evaluate((el) => getComputedStyle(el).boxShadow);
  assert.notEqual(ring, 'none', 'a focused group draws no focus ring');
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('node-members-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 5000 });
  const rows = await dialog.locator('[data-testid^="all-members-row-"]').count();
  assert.equal(rows, 12, `the list shows ${rows} of the 12 members`);
  await settled(page);
  // The first row's button may show its tooltip on keyboard focus; Escape dismisses the topmost layer first.
  if (await page.locator('[role="tooltip"]').count() > 0) await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  assert.ok(await group.evaluate((el) => el === document.activeElement), 'closing the list does not return focus to the group');
}

/** Every palette colour, painted with its initials, reads at WCAG AA (4.5:1) in this theme. */
async function initialsAreReadable({ page, url }) {
  await page.goto(url('avatar-palette'));
  const palette = page.getByTestId('avatar-palette');
  await palette.waitFor({ state: 'visible' });
  const { pairs, swatches } = await palette.evaluate((root) => ({
    swatches: Number(root.dataset.swatches),
    pairs: [...root.querySelectorAll('[data-avatar] > span')].map((el) => ({ fill: getComputedStyle(el).backgroundColor, ink: getComputedStyle(el).color, text: el.textContent })),
  }));
  const channels = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);
  const luminance = (rgb) => channels(rgb).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  assert.equal(new Set(pairs.map((p) => p.fill)).size, swatches, `the scenario paints ${new Set(pairs.map((p) => p.fill)).size} of the ${swatches} colours`);
  for (const p of pairs) {
    const [hi, lo] = [luminance(p.fill), luminance(p.ink)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    assert.ok(ratio >= 4.5, `initials "${p.text}" in ${p.ink} on ${p.fill} are ${ratio.toFixed(2)}:1 (AA needs 4.5)`);
  }
}

export const AVATAR_COLOUR_CHECKS = { initialsAreReadable, theGroupOpensTheListFromTheKeyboard };
export const AVATAR_GROUP_GEOMETRY = Object.fromEntries(AVATAR_GROUP_SCENARIOS.map((s) => [`groupFitsTheBar:${s}`, groupFitsTheBar(s)]));
