import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

/**
 * Ask an admin, at 390px and on a desktop. In the store, Requests shows the waiting request with
 * its 44px Approve and Decline inside the view and its long note wrapped; approving installs it
 * and the request then reads "Approved by carol". In the Scratchpad, the request card sits above
 * the notes, inside the view, its buttons 44px, the composer still on screen below it, and its
 * Approve opens Requests. axe finds nothing serious in either.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function fits(page, selector, width, what) {
  const boxes = await page.locator(selector).evaluateAll((nodes) => nodes.map((n) => ({ id: n.dataset.testid, ...n.getBoundingClientRect().toJSON() })));
  assert.ok(boxes.length > 0, `${what}: none drawn`);
  for (const b of boxes) {
    assert.ok(b.height >= 44, `${what} ${b.id} is ${b.height}px tall`);
    assert.ok(b.x >= -0.5 && b.x + b.width <= width + 0.5, `${what} ${b.id} leaves the ${width}px view`);
  }
}

async function noSidewaysScroll(page, within) {
  const overflow = await page.evaluate((sel) => {
    const doc = document.documentElement.scrollWidth - window.innerWidth;
    const inner = [...document.querySelectorAll(`${sel} p`)].map((p) => p.scrollWidth - p.clientWidth);
    return Math.max(doc, ...inner);
  }, within);
  assert.ok(overflow <= 0, `something scrolls sideways by ${overflow}px`);
}

async function axeClean(page, selector) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], 'no serious axe finding');
}

async function aRequestIsAnsweredFromTheStore({ page, url, viewport }) {
  await page.goto(url('app-store-requests'));
  const card = page.getByTestId('apps-ask-to-answer');
  await card.waitFor({ state: 'visible' });
  await fits(page, '[data-testid="apps-ask-approve"], [data-testid="apps-ask-decline"]', viewport.width, 'answer');
  await noSidewaysScroll(page, '[data-testid="apps-requests"]');
  await axeClean(page, '[data-testid="apps-requests"]');
  await page.getByTestId('apps-ask-approve').click();
  await page.getByTestId('apps-ask-install').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="apps-ask-state"]')?.textContent === 'Approved by carol', undefined, { timeout: 10000 });
}

async function aRequestCardSitsInTheScratchpad({ page, url, viewport }) {
  await page.goto(url('scratchpad-asked'));
  const card = page.getByTestId('scratchpad-ask-card');
  await card.waitFor({ state: 'visible' });
  await fits(page, '[data-testid="scratchpad-ask-approve"], [data-testid="scratchpad-ask-decline"]', viewport.width, 'card button');
  await noSidewaysScroll(page, '[data-testid="scratchpad-asks"]');
  const composer = await page.locator('textarea').last().boundingBox();
  const cardBox = await card.boundingBox();
  assert.ok(composer !== null && composer.y + composer.height <= viewport.height + 0.5, 'the composer is still on screen');
  assert.ok(cardBox.y + cardBox.height <= composer.y, 'the card does not cover the composer');
  await axeClean(page, '[data-testid="scratchpad-asks"]');
  await page.getByTestId('scratchpad-ask-approve').click();
  assert.equal(await page.evaluate(() => window.__openedRequests === true), true, 'Approve opens Requests');
}

export const APP_REQUEST_CHECKS = { aRequestIsAnsweredFromTheStore, aRequestCardSitsInTheScratchpad };
