/**
 * The shell in each look. A page inside the shell must be exactly as tall as the room the shell
 * gives it: the solid and glass looks inset the sheet by a gap, and a page that worked its height
 * out from the window instead (OfficeLayout once did: 100dvh - 3.5rem) is taller than its panel
 * there, so its last row is cut off and the whole page scrolls. Classic hid that, which is why
 * these run in the default look and ask for the other two by name.
 */
import assert from 'node:assert/strict';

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

/** The workspace switcher's chevron belongs to the name: it sits beside it, not at the far end of the bar. */
async function theSwitcherChevronSitsBesideTheName({ page, url }) {
  await page.goto(url('app-space-page'));
  const name = page.getByTestId('workspace-switcher-name');
  await name.waitFor({ state: 'visible' });
  await settled(page);
  const m = await page.evaluate(() => {
    const switcher = document.querySelector('[data-testid="workspace-switcher"]');
    const name = switcher.querySelector('[data-testid="workspace-switcher-name"]').getBoundingClientRect();
    const chevron = [...switcher.querySelectorAll('svg')].pop().getBoundingClientRect();
    return { gap: chevron.left - name.right, nameWidth: name.width };
  });
  assert.ok(m.gap >= 0 && m.gap <= 24, `the chevron is ${m.gap.toFixed(0)}px from the name (the name is ${m.nameWidth.toFixed(0)}px wide)`);
}

export const LOOK_CHECKS = { aPageIsAsTallAsItsPanelInEveryLook, theSwitcherChevronSitsBesideTheName };
