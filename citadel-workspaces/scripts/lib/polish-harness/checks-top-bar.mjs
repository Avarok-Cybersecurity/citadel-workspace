/** The top bar's room belongs to the workspace's name: the tile stands beside the menu button, and an ordinary name is whole on a phone. */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/** The app's own root font (lib/appearance-settings.ts): how wide a name is depends on it. */
const APP_ROOT = '14px';

async function theBarsRoomIsTheNames({ page, url, viewport }) {
  await page.goto(url('space-day') + '&tab=page&node=root');
  const name = page.getByTestId('workspace-switcher-name');
  await name.waitFor({ state: 'visible' });
  await page.evaluate((px) => { document.documentElement.style.fontSize = px; }, APP_ROOT);
  await settled(page);
  for (const width of viewport.width < 768 ? [390, 360] : [viewport.width]) {
    await page.setViewportSize({ width, height: viewport.height });
    await settled(page);
    const m = await page.evaluate(() => {
      const at = (selector) => document.querySelector(selector).getBoundingClientRect();
      const words = document.querySelector('[data-testid="workspace-switcher-name"] > span');
      const before = [...document.querySelectorAll('header [data-testid="sidebar-toggle"], header svg[role="img"]')].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0).map((b) => b.right);
      return { gap: at('[data-testid="workspace-logo"]').left - Math.max(...before), words: words.textContent, cut: words.scrollWidth - words.clientWidth, height: at('[data-testid="workspace-switcher"]').height };
    });
    assert.ok(m.gap <= 16, `at ${width}px the workspace's tile stands ${m.gap.toFixed(0)}px after the control before it`);
    assert.ok(m.words.length >= 14, `"${m.words}" is too short a name to be cut`);
    assert.ok(m.cut <= 0, `at ${width}px "${m.words}" is cut by ${m.cut}px`);
    if (width < 768) assert.ok(m.height >= 44, `the switcher is ${m.height}px tall on a phone`);
  }
}

export const TOP_BAR_CHECKS = { theBarsRoomIsTheNames };
