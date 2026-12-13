import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * Reviews on an app's page, at 390px and on a desktop: the card carries the workspace's rating;
 * on the page the five stars are 44px targets inside the view, a long unbroken review wraps
 * inside its section instead of pushing the page sideways, and posting a rating puts "You" at
 * the top of the server's list with the new average. axe finds nothing serious in the section.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function anAppsReviewsFitAndPost({ page, url, viewport }) {
  await page.goto(url('app-store-reviews'));
  await page.getByTestId('apps-tab-browse').click();
  const card = page.locator('[data-testid="apps-listing"][data-app-id="dev.example.poll"]');
  assert.equal(await card.getByTestId('apps-listing-rating').textContent(), '★ 3.5 (2)', 'the card carries the rating');
  await card.getByTestId('apps-listing-card').click();
  const section = page.getByTestId('apps-reviews');
  await section.getByTestId('apps-reviews-rating').waitFor({ state: 'visible' });
  const box = await section.boundingBox();
  for (const n of [1, 2, 3, 4, 5]) {
    const b = await page.getByTestId(`apps-review-star-${n}`).boundingBox();
    assert.ok(b.height >= 44 && b.width >= 44, `star ${n} is ${b.width}x${b.height}`);
    assert.ok(b.x >= -0.5 && b.x + b.width <= viewport.width + 0.5, `star ${n} leaves the view`);
  }
  const reviews = await page.getByTestId('apps-review').evaluateAll((nodes) => nodes.map((n) => {
    const r = n.getBoundingClientRect();
    const words = n.querySelector('p');
    return { author: n.dataset.author, right: r.right, textRight: words ? words.getBoundingClientRect().right : r.right, scroll: words ? words.scrollWidth - words.clientWidth : 0 };
  }));
  for (const r of reviews) {
    assert.ok(r.textRight <= box.x + box.width + 0.5 && r.scroll <= 0, `${r.author}'s review overruns its section: ${JSON.stringify(r)}`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="apps-reviews"]').withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], 'no serious axe finding');

  await page.getByTestId('apps-review-star-5').click();
  await page.getByTestId('apps-review-text').fill('Quick to set up');
  await page.getByTestId('apps-review-post').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="apps-reviews-rating"]')?.textContent === '4.0 out of 5 · 3 ratings', undefined, { timeout: 10000 });
  assert.equal(await page.getByTestId('apps-review').first().getAttribute('data-author'), 'alice', 'the new review is first');
  assert.equal(await page.getByTestId('apps-review-post').textContent(), 'Update review');
}

export const APP_REVIEW_CHECKS = { anAppsReviewsFitAndPost };
