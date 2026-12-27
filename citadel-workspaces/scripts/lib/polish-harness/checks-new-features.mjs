import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { inItsTypeface, settled } from './checks-controls.mjs';
import { tabKey } from './checks-home.mjs';

/**
 * SlideshowModal and the new-features invitation to volunteer, at 390px and on a desktop, light and
 * dark: the dialog stays on screen; its header, slide, settings row, chevrons and footer stack without
 * touching, so the settings row is always in sight;
 * no title runs under the close button and no text is clipped or scrolls sideways; Skip is at the
 * far left and Next or Finish at the far right; every target is 44px; the picture keeps its shape
 * while the skeleton holds its place, and nothing moves when it lands; under reduced motion the
 * still frame shows and plays only when asked. By keyboard (Option+Tab in WebKit) every chevron and
 * answer is reached without leaving the dialog, the arrows turn the page, and Esc closes it. Axe
 * finds nothing serious in the dialog.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5
  && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const show = (b) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;

/** `waitUntil`: 'domcontentloaded' where a check holds the picture back, which `load` would wait for. */
async function open(page, url, scenario, testId, waitUntil = 'load') {
  await page.goto(url(scenario), { waitUntil });
  const dialog = page.getByTestId(testId);
  await dialog.waitFor({ state: 'visible' });
  if (waitUntil !== 'load') await inItsTypeface(page);
  await settled(page);
  return dialog;
}

async function pictureLanded(page) {
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-testid="slide-media-image"]');
    return img !== null && img.complete && img.naturalWidth > 0 && document.querySelector('[data-testid="slide-media-skeleton"]') === null;
  }, undefined, { timeout: 10_000 });
}

async function axe(page) {
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(WCAG).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
}

/** The geometry every slide must keep, whatever it holds. */
async function layoutHolds(page, viewport, dialog) {
  const phone = viewport.width < 500;
  const d = await dialog.boundingBox();
  const margin = phone ? 8 : 16;
  assert.ok(d.x >= margin && d.x + d.width <= viewport.width - margin && d.y >= margin - 0.5 && d.y + d.height <= viewport.height - margin + 0.5,
    `the dialog ${show(d)} is not inside a ${viewport.width}x${viewport.height} screen with ${margin}px to spare`);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(sideways <= 0, `the page scrolls sideways by ${sideways}px`);

  const parts = [];
  for (const id of ['slideshow-header', 'slideshow-main', 'slideshow-settings-band', 'slideshow-chevrons', 'slideshow-footer']) {
    const part = page.getByTestId(id);
    if (await part.count() === 0) continue;
    const b = await part.boundingBox();
    assert.ok(inside(b, d), `${id} ${show(b)} leaves the dialog ${show(d)}`);
    const spill = await part.evaluate((n) => n.scrollWidth - n.clientWidth);
    assert.ok(spill <= 1, `${id} scrolls sideways by ${spill}px`);
    if (parts.length > 0) {
      const [prevId, prev] = parts[parts.length - 1];
      assert.ok(b.y >= prev.y + prev.height - 0.5, `${id} ${show(b)} overlaps ${prevId} ${show(prev)}`);
    }
    parts.push([id, b]);
  }

  const close = await page.getByRole('button', { name: 'Close' }).boundingBox();
  for (const id of ['slideshow-title', 'slideshow-slide-name']) {
    const text = page.getByTestId(id);
    const b = await text.boundingBox();
    assert.ok(!overlaps(b, close), `${id} ${show(b)} runs under the close button ${show(close)}`);
    const clipped = await text.evaluate((n) => Math.max(n.scrollWidth - n.clientWidth, n.scrollHeight - n.clientHeight));
    assert.ok(clipped <= 1, `${id} is clipped by ${clipped}px`);
  }

  const footer = await page.getByTestId('slideshow-footer').boundingBox();
  const skip = await page.getByTestId('slideshow-skip').boundingBox();
  const primary = await page.getByTestId('slideshow-primary').boundingBox();
  const pad = phone ? 20 : 28;
  assert.ok(Math.abs(skip.x - (footer.x + pad)) <= 1, `Skip ${show(skip)} is not at the footer's far left ${show(footer)}`);
  assert.ok(Math.abs(footer.x + footer.width - pad - (primary.x + primary.width)) <= 1, `the answer ${show(primary)} is not at the footer's far right ${show(footer)}`);
  assert.ok(Math.abs((skip.y + skip.height / 2) - (primary.y + primary.height / 2)) <= 1, 'Skip and the answer are not on one line');
  assert.ok(!overlaps(skip, primary), `Skip ${show(skip)} touches the answer ${show(primary)}`);

  const targets = [['Skip', skip], ['the answer', primary]];
  for (const id of ['slideshow-previous', 'slideshow-next-chevron', 'slide-media-toggle']) {
    if (await page.getByTestId(id).count() > 0) targets.push([id, await page.getByTestId(id).boundingBox()]);
  }
  if (phone) targets.push(['Close', close]);
  for (const [what, b] of targets) assert.ok(b.height >= 43.5 && b.width >= 43.5, `${what} is ${show(b)}, under 44px`);

  const main = await page.getByTestId('slideshow-main').boundingBox();
  if (await page.getByTestId('slide-media').count() > 0) {
    const figure = await page.getByTestId('slide-media').boundingBox();
    const toggle = await page.getByTestId('slide-media-toggle').boundingBox();
    assert.ok(Math.abs(figure.width / figure.height - 560 / 300) < 0.02, `the picture ${show(figure)} is not 560:300`);
    assert.ok(inside(toggle, figure), `the pause button ${show(toggle)} leaves the picture ${show(figure)}`);
    assert.ok(figure.x >= main.x + pad - 1 && figure.x + figure.width <= main.x + main.width - pad + 1, `the picture ${show(figure)} leaves the slide's column`);
    assert.ok(Math.abs(figure.x + figure.width / 2 - (main.x + main.width / 2)) <= 8, `the picture ${show(figure)} is not centred in the slide`);
    assert.ok(figure.height <= viewport.height * 0.28 + 1, `the picture ${show(figure)} takes more than 28% of a ${viewport.height}px screen`);
  }
  if (await page.getByTestId('slideshow-settings').count() > 0) {
    const settings = await page.getByTestId('slideshow-settings').boundingBox();
    assert.ok(Math.abs(settings.x - (main.x + pad)) <= 1 && settings.x + settings.width <= main.x + main.width - pad + 1, `the settings row ${show(settings)} is not in the slide's column`);
    assert.ok(settings.y + settings.height <= d.y + d.height, `the settings row ${show(settings)} is below the dialog's edge`);
  }
}

async function theInvitationFits({ page, url, viewport }, inPage) {
  const dialog = await open(page, url, inPage ? 'new-features-volunteer-in-page' : 'new-features-volunteer', 'new-features-modal');
  await pictureLanded(page);
  await layoutHolds(page, viewport, dialog);
  assert.equal(await page.getByTestId('slideshow-title').textContent(), 'What’s new');
  assert.equal(await page.getByTestId('slideshow-chevrons').count(), 0, 'one slide draws no chevrons');
  assert.equal(await page.getByTestId('slideshow-primary').textContent(), 'Finish');
  const row = await page.getByTestId('volunteer-invite-row').boundingBox();
  const sw = page.getByRole('switch', { name: 'Turn on Volunteer Mode' });
  const swBox = await sw.boundingBox();
  assert.ok(row.height >= 43.5, `the switch's row is ${row.height}px tall`);
  assert.ok(inside(swBox, row), `the switch ${show(swBox)} leaves its row ${show(row)}`);
  const words = await page.getByTestId('volunteer-invite-words').boundingBox();
  assert.ok(!overlaps(words, swBox), `the row's words ${show(words)} run under the switch ${show(swBox)}`);
  if (inPage) assert.ok((await page.getByTestId('volunteer-invite-row').textContent()).includes('background'), 'the in-page note is missing');
  assert.equal(await sw.getAttribute('aria-checked'), 'false', 'it starts off');
  await page.getByTestId('volunteer-invite-row').click({ position: { x: 4, y: row.height / 2 } });
  assert.equal(await sw.getAttribute('aria-checked'), 'true', 'a tap anywhere on the row turns it on');
  await axe(page);
}

async function theSkeletonHoldsThePicturesPlace({ page, url, viewport }) {
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  // A request still held when the check ends belongs to a page that is gone; continuing it then is not a failure.
  await page.route('**/new-features/*.gif', async (route) => { await held; await route.continue().catch(() => undefined); });
  try {
    const dialog = await open(page, url, 'new-features-volunteer', 'new-features-modal', 'domcontentloaded');
    const skeleton = page.getByTestId('slide-media-skeleton');
    await skeleton.waitFor({ state: 'visible' });
    const figure = await page.getByTestId('slide-media').boundingBox();
    const ghost = await skeleton.boundingBox();
    // The frame's inside, within its border, is what the skeleton fills.
    const within = await page.getByTestId('slide-media').evaluate((n) => ({ width: n.clientWidth, height: n.clientHeight }));
    assert.ok(Math.abs(ghost.width - within.width) <= 1 && Math.abs(ghost.height - within.height) <= 1, `the skeleton ${show(ghost)} does not fill the picture's frame ${within.width}x${within.height}`);
    assert.ok(figure.height > 100, `the picture's frame is ${figure.height}px tall while it loads`);
    const text = await page.getByTestId('slideshow-body').boundingBox();
    release();
    await pictureLanded(page);
    const after = await page.getByTestId('slide-media').boundingBox();
    const textAfter = await page.getByTestId('slideshow-body').boundingBox();
    assert.ok(Math.abs(after.height - figure.height) <= 0.5 && Math.abs(textAfter.y - text.y) <= 0.5, `the slide moved when the picture landed: ${show(figure)} -> ${show(after)}`);
    await layoutHolds(page, viewport, dialog);
  } finally {
    release();
    await page.unroute('**/new-features/*.gif');
  }
}

async function thePictureIsStillUntilAsked({ page, url }) {
  await open(page, url, 'new-features-volunteer', 'new-features-modal');
  await pictureLanded(page);
  const img = page.getByTestId('slide-media-image');
  assert.match(await img.getAttribute('src'), /volunteer-network-still\.gif$/, 'reduced motion shows the still frame');
  await page.getByRole('button', { name: 'Play animation' }).click();
  assert.match(await img.getAttribute('src'), /volunteer-network\.gif$/, 'Play plays it');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, url, 'new-features-volunteer', 'new-features-modal');
  await pictureLanded(page);
  assert.match(await img.getAttribute('src'), /volunteer-network\.gif$/, 'with motion allowed it plays');
  await page.getByRole('button', { name: 'Pause animation' }).click();
  assert.match(await img.getAttribute('src'), /volunteer-network-still\.gif$/, 'Pause stops it on the still frame');
}

/**
 * Presses Tab (Option+Tab in WebKit), or with Shift to go back, until `testId` has focus; every stop on
 * the way must be inside the dialog. Not round the end: Radix's trap wraps a plain Tab only, so in
 * WebKit an Option+Tab past the last control stays on it (true of every Radix dialog in the app).
 */
async function tabTo(page, testId, back = false) {
  const trail = [];
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press(back ? `Shift+${tabKey(page)}` : tabKey(page));
    const at = await page.evaluate(() => ({ id: document.activeElement?.dataset.testid ?? `${document.activeElement?.tagName}:${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim().slice(0, 20)}`, inDialog: document.activeElement?.closest('[role="dialog"]') !== null }));
    assert.ok(at.inDialog, `focus left the dialog for ${at.id}`);
    if (at.id === testId) return;
    trail.push(at.id);
  }
  assert.fail(`${testId} was not reached by keyboard; focus went ${trail.join(' > ')}`);
}

async function theSlideshowIsDrivenByKeyboard({ page, url, viewport }) {
  const dialog = await open(page, url, 'slideshow-three', 'three-slides');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'dialog', 'focus starts on the dialog, not a control');
  for (const id of ['slide-media-toggle', 'slideshow-next-chevron']) await tabTo(page, id);
  await page.keyboard.press('Enter');
  assert.equal(await page.getByTestId('slideshow-slide').getAttribute('data-slide'), 'two');
  assert.equal(await page.getByTestId('slideshow-announcement').textContent(), 'Slide 2 of 3: A much longer slide name that has to wrap onto a second line on a phone');
  await settled(page);
  await layoutHolds(page, viewport, dialog);
  for (const id of ['slideshow-skip', 'slideshow-primary']) await tabTo(page, id);
  await tabTo(page, 'slideshow-previous', true);
  const prev = await page.getByTestId('slideshow-previous').boundingBox();
  const next = await page.getByTestId('slideshow-next-chevron').boundingBox();
  const nav = await page.getByTestId('slideshow-chevrons').boundingBox();
  assert.ok(prev.x - nav.x <= 29 && nav.x + nav.width - (next.x + next.width) <= 29, `the chevrons ${show(prev)} ${show(next)} are not at the row's ends ${show(nav)}`);
  await page.keyboard.press('Enter');
  assert.equal(await page.getByTestId('slideshow-slide').getAttribute('data-slide'), 'one', 'the back chevron, by keyboard, turns back');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'slideshow-next-chevron', 'focus passed to the forward chevron when the back one went');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByTestId('slideshow-slide').getAttribute('data-slide'), 'three');
  assert.equal(await page.getByTestId('slideshow-next-chevron').count(), 0, 'no forward chevron on the last slide');
  assert.equal(await page.getByTestId('slideshow-primary').textContent(), 'Finish');
  await page.keyboard.press('Escape');
  await page.getByTestId('three-slides').waitFor({ state: 'detached' });
  assert.equal(await page.getByTestId('closed-with').textContent(), 'dismiss');
  await axeAfterReopen(page, url);
}

async function axeAfterReopen(page, url) {
  await open(page, url, 'slideshow-three', 'three-slides');
  await page.getByTestId('slideshow-next-chevron').click();
  await settled(page);
  await axe(page);
}

export const NEW_FEATURES_CHECKS = {
  theVolunteerInvitationFits: (ctx) => theInvitationFits(ctx, false),
  theInPageVolunteerInvitationFits: (ctx) => theInvitationFits(ctx, true),
  theSkeletonHoldsThePicturesPlace,
  thePictureIsStillUntilAsked,
  theSlideshowIsDrivenByKeyboard,
};
