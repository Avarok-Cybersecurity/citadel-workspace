/**
 * The shell in each look. A page inside the shell must be exactly as tall as the room the shell
 * gives it: the solid and glass looks inset the sheet by a gap, and a page that worked its height
 * out from the window instead (OfficeLayout once did: 100dvh - 3.5rem) is taller than its panel
 * there, so its last row is cut off and the whole page scrolls. Classic hid that, which is why
 * these run in the default look and ask for the other two by name.
 */
import assert from 'node:assert/strict';
import { paintedContrast } from './painted-contrast.mjs';

const LOOKS = [['the default look', ''], ['classic', '&material=classic'], ['solid', '&material=solid'], ['glass, Prism', '&material=glass&strength=prism']];

async function settled(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}

/** A space's page fills its panel and no more, and the composer's last row is inside it, in every look. */
async function aPageIsAsTallAsItsPanelInEveryLook({ page, url }) {
  for (const [look, query] of LOOKS) {
    await page.goto(url('app-space-page') + query);
    await page.getByTestId('chat-composer').waitFor({ state: 'visible' });
    await settled(page);
    const m = await page.evaluate(() => {
      const main = document.getElementById('main-content');
      const content = main.getBoundingClientRect();
      const style = getComputedStyle(main);
      const room = { top: content.top + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth), bottom: content.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth) };
      const pageBox = document.querySelector('[data-testid="office-layout"]').getBoundingClientRect();
      const composer = document.querySelector('[data-testid="chat-composer"]').getBoundingClientRect();
      const rows = [...document.querySelectorAll('[data-testid="office-layout"] [data-surface="over"]')].map((e) => e.getBoundingClientRect().bottom);
      return { room, page: { top: pageBox.top, bottom: pageBox.bottom }, composerBottom: composer.bottom, lastRow: Math.max(...rows), scrolls: main.scrollHeight - main.clientHeight };
    });
    const where = `${look}: page ${m.page.top.toFixed(1)}..${m.page.bottom.toFixed(1)} in room ${m.room.top.toFixed(1)}..${m.room.bottom.toFixed(1)}`;
    assert.ok(Math.abs(m.page.top - m.room.top) <= 1 && Math.abs(m.page.bottom - m.room.bottom) <= 1, `the page is not the height of its panel (${where})`);
    assert.ok(m.scrolls <= 1, `${look}: the whole page scrolls by ${m.scrolls}px inside its panel`);
    assert.ok(m.composerBottom <= m.room.bottom + 1 && m.lastRow <= m.room.bottom + 1, `${look}: the composer's last row ends at ${m.lastRow.toFixed(1)}, below the panel's ${m.room.bottom.toFixed(1)}`);
  }
}

/** The workspace switcher's chevron belongs to the name: it sits beside it, not at the far end of the bar, and points down, at the menu it opens. */
async function theSwitcherChevronSitsBesideTheName({ page, url }) {
  await page.goto(url('app-space-page'));
  const name = page.getByTestId('workspace-switcher-name');
  await name.waitFor({ state: 'visible' });
  await settled(page);
  const m = await page.evaluate(() => {
    const switcher = document.querySelector('[data-testid="workspace-switcher"]');
    const name = switcher.querySelector('[data-testid="workspace-switcher-name"]').getBoundingClientRect();
    const arrow = [...switcher.querySelectorAll('svg')].pop();
    const chevron = arrow.getBoundingClientRect();
    return { gap: chevron.left - name.right, nameWidth: name.width, arrow: [...arrow.classList].find((c) => c.startsWith('lucide-chevron')) ?? null };
  });
  assert.ok(m.gap >= 0 && m.gap <= 24, `the chevron is ${m.gap.toFixed(0)}px from the name (the name is ${m.nameWidth.toFixed(0)}px wide)`);
  assert.equal(m.arrow, 'lucide-chevron-down', `the switcher's arrow is ${m.arrow}: a menu opens under the name, so it points down`);
}

const AA = 4.5;
const AA_LARGE = 3;
/** A floating layer in each place it is hardest to read: a modal dialog, and a card with no scrim over a white picture. */
const FLOATING = [['bug-report-dialog', '[role="dialog"][data-surface="float"]'], ['call-over-white', '[data-surface="float"]']];

/**
 * Floating layers are translucent, and their text is readable as painted.
 *
 * Every other check in this sweep runs with prefers-reduced-motion, and under that preference (and
 * Lite motion, which is what a CI runner's four cores choose) the look makes floating layers
 * opaque on purpose. So the sweep's axe pass has only ever seen opaque dialogs, and says nothing
 * about translucent ones. This check takes the preference away, and then refuses to pass unless the
 * layer it measures really is see-through: opacity below 1, the opacity the rules derived, a
 * backdrop filter on it, and a painted colour that is not the plain tint. Then it reads contrast off
 * the pixels (painted-contrast.mjs), because nothing computed can.
 *
 * Pixels are read in Chromium only. Playwright's WebKit does not paint backdrop-filter into a
 * screenshot at all (a 1%-black box with brightness(0.2) over white captures as white), so its
 * pixels are not what Safari shows; there the layer is still required to be translucent.
 */
async function floatingLayersAreTranslucentAndReadableAsPainted({ page, url }) {
  const paints = page.context().browser().browserType().name() === 'chromium';
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  try {
    for (const [scenario, selector] of FLOATING) {
      await page.goto(url(scenario));
      await page.locator(selector).first().waitFor({ state: 'visible' });
      await settled(page);
      await page.waitForTimeout(400); // the layer's own entrance, which ends at full opacity
      const tier = await page.evaluate(() => [...document.documentElement.classList].filter((c) => c === 'lite-motion' || c === 'reduce-motion'));
      assert.deepEqual(tier, [], `${scenario}: the page is on a motion tier that makes floating layers opaque, so this would measure a solid card`);
      const m = await paintedContrast(page, selector);
      assert.ok(m.alpha < 1, `${scenario}: the floating layer is opaque (background alpha ${m.alpha}); a translucent one is what this check exists to measure`);
      assert.ok(Math.abs(m.alpha - m.declared) < 0.005, `${scenario}: the layer paints at ${m.alpha}, not the ${m.declared} the look derived`);
      assert.notEqual(m.backdrop, 'none', `${scenario}: the layer is see-through with no backdrop filter, which puts sharp text behind text`);
      assert.match(m.backdrop, /contrast\(0\.5\) brightness/, `${scenario}: the backdrop guard is missing from ${m.backdrop}`);
      assert.ok(m.texts.length >= 3, `${scenario}: only ${m.texts.length} piece(s) of text were found to measure`);
      if (!paints) continue;
      const low = m.texts.filter((t) => t.ratio < (t.large ? AA_LARGE : AA));
      assert.deepEqual(low.map((t) => `"${t.text}" ${t.ratio.toFixed(2)}`), [], `${scenario}: text on the translucent layer is below AA as painted`);
    }
  } finally {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
}

export const LOOK_CHECKS = { aPageIsAsTallAsItsPanelInEveryLook, theSwitcherChevronSitsBesideTheName, floatingLayersAreTranslucentAndReadableAsPainted };
