import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * The App Store page at 390px and on a desktop: it opens on Featured with a Citadel app; the four
 * tabs, the search and every category are 44px targets inside the view; nothing scrolls sideways;
 * axe finds nothing serious. Then the install flow runs to the end from Featured: a category opens
 * Browse narrowed to it, the listing opens, "Just for me" is chosen, consent is given, and the
 * kernel's fake holds exactly that install.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const inView = (b, width) => b.x >= -0.5 && b.x + b.width <= width + 0.5;

async function targetsFit(page, selector, width, what) {
  const boxes = await page.locator(selector).evaluateAll((nodes) => nodes.map((n) => ({ id: n.dataset.testid ?? n.dataset.category, ...n.getBoundingClientRect().toJSON() })));
  assert.ok(boxes.length > 0, `${what}: none drawn`);
  for (const b of boxes) {
    assert.ok(b.height >= 44, `${what} ${b.id} is ${b.height}px tall`);
    assert.ok(inView(b, width), `${what} ${b.id} ${JSON.stringify(b)} leaves the ${width}px view`);
  }
}

async function theStoreFits({ page, url, viewport }) {
  await page.goto(url('app-store-page'));
  await page.getByTestId('store-hero').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('apps-tab-featured').getAttribute('data-state'), 'active', 'it opens on Featured');
  assert.equal(await page.getByTestId('store-hero').getAttribute('data-app-id'), 'net.avarok.calendar', 'the Citadel app is featured');
  await targetsFit(page, '[data-testid^="apps-tab-"]', viewport.width, 'tab');
  await targetsFit(page, '[data-testid="apps-search"], [data-testid="store-hero-open"], [data-testid="store-see-all"]', viewport.width, 'control');
  await targetsFit(page, '[data-testid="store-category"]', viewport.width, 'category');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the store scrolls sideways by ${overflow}px`);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="app-store"]').withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], 'no serious axe finding');
}

async function theStoreInstallsFromFeatured({ page, url }) {
  await page.goto(url('app-store-page'));
  await page.getByTestId('store-hero').waitFor({ state: 'visible' });
  await page.locator('[data-testid="store-category"][data-category="communication"]').click();
  assert.equal(await page.getByTestId('apps-tab-browse').getAttribute('data-state'), 'active', 'a category opens Browse');
  const cards = page.getByTestId('apps-browse').getByTestId('apps-listing-card');
  await cards.first().waitFor({ state: 'visible' });
  assert.deepEqual(await cards.evaluateAll((n) => n.map((c) => c.dataset.appId)), ['dev.example.poll'], 'Browse is narrowed to the category');
  await cards.first().click();
  await page.getByTestId('apps-detail-install').click();
  await page.getByTestId('apps-scope-self').check();
  await page.getByTestId('apps-scope-continue').click();
  await page.getByTestId('apps-consent').waitFor({ state: 'visible' });
  await page.mouse.move(10, 10);
  await page.mouse.move(20, 20);
  await page.waitForFunction(() => !document.querySelector('[data-testid="apps-consent-install"]')?.disabled, undefined, { timeout: 5000 });
  await page.getByTestId('apps-consent-install').click();
  await page.getByTestId('apps-install-done').waitFor({ state: 'visible', timeout: 10000 });
  assert.deepEqual(await page.evaluate(() => window.__installs()), [['dev.example.poll', { SelfOnly: 'alice' }]], 'installed just for the member');
}

export const APP_STORE_CHECKS = { theStoreFits, theStoreInstallsFromFeatured };
