/**
 * Where a finger reaches a switch, a checkbox and a radio (check-mobile-fit.mjs). They are drawn smaller than a
 * 44px target, so their boxes say nothing: this taps around each one's middle with `elementFromPoint` and counts
 * how far it is still the control, or the label that works it. Live audit D22: every one took a tap within 24px.
 */
import assert from 'node:assert/strict';

const REACH = 43;
const SCENES = ['settings-appearance', 'settings-notifications', 'settings-privacy', 'settings-advanced', 'role-permissions', 'member-permissions'];
const CONTROLS = ':is([role="switch"], [role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"])';

function unreachable({ controls, reach }) {
  const all = [...document.querySelectorAll(controls)].filter((el) => !el.disabled && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 1);
  const found = [];
  for (const el of all) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const b = el.getBoundingClientRect();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const labels = [...(el.labels ?? []), ...(el.id ? document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`) : [])];
    const at = (dx, dy) => document.elementFromPoint(x + dx, y + dy);
    const mine = (t) => t !== null && (el.contains(t) || labels.some((l) => l.contains(t)));
    const far = (dx, dy) => { let i = 0; while (i < 30 && mine(at(dx * (i + 1), dy * (i + 1)))) i += 1; return i; };
    const [wide, tall] = [far(-1, 0) + far(1, 0) + 1, far(0, -1) + far(0, 1) + 1];
    const name = (el.getAttribute('aria-label') ?? labels[0]?.textContent ?? el.id ?? el.tagName).trim().slice(0, 40);
    if (wide < reach || tall < reach) found.push(`${name}: ${wide}x${tall}`);
    const own = [[-1, -1], [1, -1], [-1, 1], [1, 1]].filter(([sx, sy]) => !mine(at(sx * (b.width / 4), sy * (b.height / 2 - 2))));
    if (own.length > 0) found.push(`${name}: a neighbour takes part of what is drawn`);
  }
  return { count: all.length, found };
}

export async function aFingerReachesEverySwitch({ page, url }) {
  const wrong = [];
  for (const scene of SCENES) {
    await page.goto(url(scene));
    await page.locator(CONTROLS).first().waitFor({ state: 'attached' });
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'not a touch screen, so this proves nothing');
    const { count, found } = await page.evaluate(unreachable, { controls: CONTROLS, reach: REACH });
    assert.ok(count > 0, `${scene} shows no control to reach`);
    wrong.push(...found.map((f) => `${scene}: ${f}`));
  }
  assert.deepEqual(wrong, [], wrong.join(' | '));
}

/** The top bar's search opens under a finger on a tablet too, where it is drawn as a field: it was 32px tall. */
export async function aTabletSearchIsATouchTarget({ page, url, viewport }) {
  await page.setViewportSize({ width: 768, height: 1024 });
  try {
    await page.goto(url('app-channel'));
    const search = page.getByTestId('top-bar-search');
    await search.waitFor({ state: 'visible' });
    const [field, bar] = [await search.boundingBox(), await page.locator('header').first().boundingBox()];
    assert.ok(field.height >= REACH, `the search field is ${Math.round(field.height)}px tall`);
    assert.ok(field.y >= bar.y && field.y + field.height <= bar.y + bar.height + 0.5, 'the search field sticks out of the top bar');
  } finally { await page.setViewportSize(viewport); }
}

/** Every entry of a menu is a finger's 44px, and the menu, taller for it, still opens wholly on the screen. */
export async function aMenusEntriesAreTouchTargets({ page, url }) {
  const wrong = [];
  for (const [scene, what, open] of [
    ['file-manager', 'New', () => page.getByTestId('vfs-new').tap()],
    ['file-manager', "a file's menu", () => page.getByTestId('vfs-item-budget.xlsx').click({ button: 'right' })],
    ['app-dm-history', 'attach', () => page.locator('[data-testid="chat-composer"] button[aria-haspopup="menu"]').first().tap()],
  ]) {
    await page.goto(url(scene));
    await open();
    const menu = page.getByRole('menu').last();
    await menu.waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    const m = await menu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const entries = [...el.querySelectorAll('[role^="menuitem"]')].map((i) => ({ name: i.textContent.trim().slice(0, 24), h: Math.round(i.getBoundingClientRect().height) }));
      return { entries, on: r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5, box: [r.left, r.top, r.right, r.bottom].map(Math.round).join(' ') };
    });
    assert.ok(m.entries.length > 0, `${what}: the menu has no entry, so this proves nothing`);
    wrong.push(...m.entries.filter((i) => i.h < REACH).map((i) => `${what}: "${i.name}" is ${i.h}px tall`));
    if (!m.on) wrong.push(`${what}: the menu leaves the screen (${m.box})`);
  }
  assert.deepEqual(wrong, [], wrong.join(' | '));
}

/** What a phone lying down leaves above its keyboard: a longer menu must scroll to its last entry there. */
const SHORT = 180;

export async function aMenuTallerThanTheScreenScrolls({ page, url, viewport }) {
  await page.setViewportSize({ width: viewport.width, height: SHORT });
  const wrong = [];
  try {
    for (const [scene, what, open] of [
      ['app-dm', 'More chat actions', () => page.getByRole('button', { name: 'More chat actions' }).press('Enter')],
      ['file-manager', "a file's menu", () => page.getByTestId('vfs-item-budget.xlsx').click({ button: 'right' })],
    ]) {
      await page.goto(url(scene));
      await open();
      const menu = page.getByRole('menu').last();
      await menu.waitFor({ state: 'visible' });
      await page.waitForTimeout(300);
      const m = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const last = [...el.querySelectorAll('[role^="menuitem"]')].at(-1);
        last.scrollIntoView({ block: 'nearest' });
        const l = last.getBoundingClientRect();
        return { needs: el.scrollHeight, top: Math.round(r.top), bottom: Math.round(r.bottom), last: last.textContent.trim(), at: [l.top, l.bottom].map(Math.round), screen: innerHeight };
      });
      assert.ok(m.needs > SHORT, `${what}: the menu is ${m.needs}px tall and fits, so this proves nothing`);
      if (m.top < 0 || m.bottom > m.screen) wrong.push(`${what}: the menu runs from ${m.top} to ${m.bottom} on a ${m.screen}px screen`);
      if (m.at[0] < 0 || m.at[1] > m.screen) wrong.push(`${what}: "${m.last}" cannot be reached (${m.at.join(' to ')})`);
    }
  } finally { await page.setViewportSize(viewport); }
  assert.deepEqual(wrong, [], wrong.join(' | '));
}
