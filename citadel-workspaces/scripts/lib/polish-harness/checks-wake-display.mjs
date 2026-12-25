import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * The notification designer (settings/WakeDisplaySection.tsx) at 390px and on a desktop: as it
 * opens, with a kind's details off, and with a person given their own rule. Each state: inside the
 * view, every button and list a 44px target, nothing scrolls sideways, and axe (WCAG 2.2 AA) finds
 * nothing in the section; the preview says what the worker would show.
 * WAKE_DISPLAY_SHOTS=<dir> photographs each state.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SECTION = '[data-testid="settings-wake-display"]';

async function shoot(page, state, width) {
  const dir = process.env.WAKE_DISPLAY_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const theme = new URL(page.url()).searchParams.get('theme');
  const engine = page.context().browser().browserType().name();
  // The harness page scrolls inside its own frame, so a full-page shot is the first screen: one at the
  // top and one at the preview.
  await page.locator(SECTION).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: join(dir, `wake-display-${state}-top-${engine}-${width}-${theme}.png`) });
  await page.getByTestId('wake-preview').evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: join(dir, `wake-display-${state}-preview-${engine}-${width}-${theme}.png`) });
}

async function audit(page, width, state) {
  const section = page.locator(SECTION);
  const box = await section.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= width + 0.5, `${state}: the section ${JSON.stringify(box)} leaves the ${width}px viewport`);
  const controls = await section.locator('button:not([role="switch"]):not([role="checkbox"]), select').evaluateAll((nodes) => nodes.map((n) => ({ text: (n.getAttribute('aria-label') ?? n.textContent).trim(), ...n.getBoundingClientRect().toJSON() })));
  for (const c of controls) assert.ok(c.height >= 44 && c.width >= 44, `${state}: "${c.text}" is a ${c.width}x${c.height} target`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${state}: the page scrolls sideways by ${overflow}px`);
  const { violations } = await new AxeBuilder({ page }).include(SECTION).withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], `${state}: axe findings`);
  await shoot(page, state, width);
}

const previewSays = async (page, title, body) => {
  await page.getByTestId('wake-preview-title').filter({ hasText: title }).waitFor({ state: 'visible' });
  assert.equal((await page.getByTestId('wake-preview-body').textContent()).trim(), body);
};

export const WAKE_DISPLAY_CHECKS = {
  theNotificationDesignerPreviewsWhatItSavesAndFits: async ({ page, url, viewport }) => {
    const width = viewport.width;
    await page.goto(url('wake-display'));
    await page.getByTestId('wake-kind-Basic-details').waitFor({ state: 'visible' });
    await previewSays(page, 'Alice Liddell', 'Sent you a notification');
    await audit(page, width, 'default');

    await page.getByTestId('wake-kind-Basic-details').click();
    await previewSays(page, 'Citadel Workspaces', 'Something new is waiting');
    await audit(page, width, 'details-off');

    await page.getByTestId('wake-sender-pick').selectOption('bartholomew');
    await page.getByTestId('wake-sender-add').click();
    await page.getByTestId('wake-sender-bartholomew-mode').selectOption('allow');
    await page.getByTestId('wake-preview-sender').selectOption('bartholomew');
    await previewSays(page, 'Bartholomew Featherstonehaugh-Montgomery', 'Sent you a notification');
    await page.getByTestId('wake-sender-bartholomew-own').click();
    await page.getByTestId('wake-preview-kind').selectOption('Call');
    await previewSays(page, 'Bartholomew Featherstonehaugh-Montgomery', 'Is calling you');
    await page.getByTestId('wake-preview-lasting').waitFor({ state: 'visible' });
    await audit(page, width, 'own-rule');
  },
};
