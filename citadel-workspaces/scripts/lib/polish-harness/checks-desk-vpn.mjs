import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The desktop's VPN switch in each look, on a phone and on a desktop: beside the clock (on a phone, at the
 * end of the foot), whole, over nothing else, its word and its dot the VPN's real state, and one press
 * turning it on. The windows' buttons give way to it, not it to them.
 */
const LOOKS = ['classic', 'ledge', 'altitude'];
/** The scene, the switch, the dot's tone, and the word beside it. */
const SCENES = [
  ['desk-vpn-off', 'false', 'neutral', null],
  ['desk-vpn-on', 'true', 'good', null],
  ['desk-vpn-blocked', 'true', 'bad', 'Blocked'],
  ['desk-vpn-reconnecting', 'true', 'warn', 'Reconnecting…'],
];

async function open(page, url, scene, look) {
  await page.goto(`${url(scene)}&look=${look}`);
  const tool = page.getByTestId('desk-vpn');
  await tool.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
  return tool;
}

async function theVpnSwitchStandsInTheBar({ page, url, viewport }) {
  const phone = viewport.width < 768;
  for (const look of LOOKS) {
    for (const [scene, checked, tone, word] of SCENES) {
      const tool = await open(page, url, scene, look);
      const at = `${scene} in ${look} at ${viewport.width}px`;
      assert.equal(await tool.getByRole('switch', { name: 'VPN' }).getAttribute('aria-checked'), checked, at);
      assert.equal(await tool.getAttribute('data-tone'), tone, at);
      const m = await tool.evaluate((n, onPhone) => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        const bar = n.closest(onPhone ? '[data-testid="desk-switcher"]' : '[data-testid="desk-tray"]');
        const sw = n.querySelector('[role="switch"]');
        const r = sw.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const shown = n.querySelector('[data-testid="desk-vpn-word"]');
        const last = [...document.querySelectorAll(onPhone ? '.desk-switches' : '[aria-label="Open windows"]')].filter((e) => e.checkVisibility()).map((e) => box(e).right);
        return { last, tool: box(n), bar: box(bar), clock: onPhone ? null : box(bar.querySelector('time')), hit: sw.contains(hit), word: shown?.checkVisibility() ? { text: shown.textContent, cut: shown.scrollWidth > shown.clientWidth } : null, scrolls: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      }, phone);
      assert.ok(m.tool.left >= m.bar.left - 0.5 && m.tool.right <= Math.min(m.bar.right, viewport.width) + 0.5 && m.tool.top >= m.bar.top - 0.5 && m.tool.bottom <= m.bar.bottom + 0.5, `${at}: the switch leaves its bar: ${JSON.stringify(m)}`);
      if (m.clock !== null) assert.ok(m.tool.right <= m.clock.left, `${at}: the switch lies over the time`);
      for (const right of phone || look !== 'altitude' ? m.last : []) assert.ok(right <= m.tool.left + 0.5, `${at}: the windows' buttons reach under the switch`);
      assert.ok(m.hit, `${at}: something lies over the switch`);
      assert.deepEqual(m.word, word === null ? null : { text: word, cut: false }, at);
      assert.equal(m.scrolls, 0, `${at}: the page scrolls sideways`);
      if (process.env.VPN_SHOTS) await page.screenshot({ path: `${process.env.VPN_SHOTS}/${scene}-${look}-${new URL(page.url()).searchParams.get('theme')}-${viewport.width}.png` });
    }
  }
}

async function onePressTurnsTheVpnOn({ page, url }) {
  for (const look of LOOKS) {
    const tool = await open(page, url, 'desk-vpn-off', look);
    await tool.getByText('VPN', { exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="desk-vpn"] [role="switch"]').getAttribute('aria-checked') === 'true');
    assert.equal(await page.getByTestId('vpn-consent').count(), 0, `${look}: a question where none is due`);
  }
  await open(page, url, 'desk-vpn-asks', 'classic');
  await page.getByTestId('desk-vpn').getByRole('switch').click();
  await page.getByTestId('vpn-consent').waitFor();
}
onePressTurnsTheVpnOn.colourBlind = true;

export const DESK_VPN_CHECKS = { theVpnSwitchStandsInTheBar, onePressTurnsTheVpnOn };
