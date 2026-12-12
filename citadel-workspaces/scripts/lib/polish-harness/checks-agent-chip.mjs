import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

/**
 * The download chip, measured in a real engine over the device's own IndexedDB: green until first
 * hovered, then settled across a reload; dismissed across a reload; absent on the installed agent.
 * Every state: 44px targets and axe (WCAG 2.2 AA, colour contrast included) once animations settle.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const chip = (page) => page.getByTestId('agent-download-chip');
const link = (page) => page.getByTestId('agent-download-chip-link');

async function audit(page, state, scope) {
  await settled(page);
  const targets = await chip(page).locator('a, button').evaluateAll((ns) => ns.map((n) => ({ name: n.getAttribute('aria-label'), ...n.getBoundingClientRect().toJSON() })));
  assert.equal(targets.length, 3, `${state}: the chip has ${targets.length} controls`);
  for (const t of targets) assert.ok(t.width >= 44 && t.height >= 44, `${state}: "${t.name}" is a ${t.width}x${t.height} target`);
  const { violations } = await new AxeBuilder({ page }).include(scope).withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], `${state}: axe findings`);
}

async function fresh(page, url, scenario) {
  await page.goto(url('agent-chip-reset'));
  await page.getByTestId('agent-chip-reset').waitFor({ state: 'attached', timeout: 8000 });
  await page.goto(url(scenario));
}

/** Wait until the device's own store (storage-utils.ts: database citadel-workspace, store keyValue) holds `true` under `key`. */
const stored = (page, key) => page.waitForFunction((k) => new Promise((resolve) => {
  const open = indexedDB.open('citadel-workspace');
  open.onsuccess = () => { const get = open.result.transaction('keyValue').objectStore('keyValue').get(k); get.onsuccess = () => { open.result.close(); resolve(get.result === true); }; get.onerror = () => resolve(false); };
  open.onerror = () => resolve(false);
}), key, { timeout: 5000 });

/**
 * The link is an icon, and axe's colour-contrast rule reads text only, so the green is measured here:
 * a graphic needs 3:1 against what it sits on (WCAG 1.4.11). Returns the ratio and the icon's luminance.
 */
const iconContrast = (page) => link(page).evaluate((n) => {
  const rgba = (c) => { const m = c.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/); if (!m) throw new Error(`unreadable colour ${c}`); return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]; };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bg = rgba(getComputedStyle(n.closest('[data-testid="chip-row"]')).backgroundColor);
  const [r, g, b, a] = rgba(getComputedStyle(n).color);
  const fg = [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)];
  const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return { ratio: (hi + 0.05) / (lo + 0.05), luminance: lum(fg) };
});

const hot = (page) => link(page).getAttribute('data-hot');

async function theChipSettlesOnceNoticedAndStaysSettled({ page, url }) {
  await fresh(page, url, 'agent-chip-worker');
  await page.waitForFunction(() => document.querySelector('[data-testid="agent-download-chip-link"]')?.getAttribute('data-hot') === 'true', undefined, { timeout: 8000 });
  assert.equal(await link(page).getAttribute('aria-label'), 'Download the agent');
  const [glyph, bolt] = await link(page).locator('svg').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().toJSON()));
  assert.ok(bolt.width < glyph.width && bolt.right > glyph.right - 2 && bolt.top < glyph.top + 2, `the bolt ${JSON.stringify(bolt)} is not a superscript of ${JSON.stringify(glyph)}`);
  await audit(page, 'hot', '[data-testid="chip-row"]');
  const rest = await iconContrast(page);
  assert.ok(rest.ratio >= 3, `the hot green is ${rest.ratio.toFixed(2)}:1 against the bar`);
  await link(page).hover();
  await settled(page);
  const hovered = await iconContrast(page);
  assert.ok(hovered.luminance < rest.luminance, 'hovering the hot link does not darken its green');
  assert.ok(hovered.ratio >= 3, `the hovered green is ${hovered.ratio.toFixed(2)}:1 against the bar`);
  await audit(page, 'hot, hovered', '[data-testid="chip-row"]');
  await page.mouse.move(0, 0);
  // Settling is a state change the page renders after the pointer leaves; read once, it raced a loaded machine.
  await page.waitForFunction(() => document.querySelector('[data-testid="agent-download-chip-link"]')?.getAttribute('data-hot') === 'false', undefined, { timeout: 5000 }).catch(() => {});
  assert.equal(await hot(page), 'false', 'the link is still hot after it was hovered');
  await stored(page, 'hot-button:agent-download-chip-link:settled');
  await page.reload();
  await chip(page).waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
  assert.equal(await hot(page), 'false', 'the link is hot again after a reload');
  await audit(page, 'settled', '[data-testid="chip-row"]');
}

async function theChipExplainsAndStaysDismissed({ page, url }) {
  await fresh(page, url, 'agent-chip-worker');
  await chip(page).waitFor({ state: 'visible', timeout: 8000 });
  await page.getByRole('button', { name: 'Why download the agent' }).click();
  const why = page.getByTestId('agent-download-chip-why');
  await why.waitFor({ state: 'visible' });
  assert.match(await why.innerText(), /background tab to sleep/);
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="agent-download-chip-why"]').withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => v.id), [], 'the explanation has axe findings');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Hide the download suggestion' }).click();
  await chip(page).waitFor({ state: 'detached' });
  await stored(page, 'agent-download-chip:dismissed');
  await page.reload();
  await page.getByTestId('chip-row').waitFor({ state: 'visible' });
  await page.waitForTimeout(500);
  assert.equal(await chip(page).count(), 0, 'the dismissed chip came back after a reload');
}

async function theChipIsAbsentOnTheInstalledAgent({ page, url }) {
  await fresh(page, url, 'agent-chip-loopback');
  await page.getByTestId('chip-row').waitFor({ state: 'visible', timeout: 8000 });
  await page.waitForTimeout(500);
  assert.equal(await chip(page).count(), 0, 'the chip shows on the installed agent');
}

export const AGENT_CHIP_CHECKS = { theChipSettlesOnceNoticedAndStaysSettled, theChipExplainsAndStaysDismissed, theChipIsAbsentOnTheInstalledAgent };
