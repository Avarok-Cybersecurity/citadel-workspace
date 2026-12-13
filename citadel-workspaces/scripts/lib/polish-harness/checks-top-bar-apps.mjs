import { strict as assert } from 'node:assert';

/**
 * A space's top-bar apps, in the real top bar at 390px and on a desktop: on a desktop Timer is a
 * 44px button in the bar, inside the view, and it opens Timer in the side panel; on a phone the
 * bar holds no such button and "More actions" has an "Open Timer" row that does the same. The
 * side panel stands beside the page (under it on a phone), never over it.
 */
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function aTopBarAppOpensInTheSidePanel({ page, url, viewport }) {
  await page.goto(url('node-bar-apps'));
  const panel = page.getByTestId('app-side-panel');
  await panel.waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await panel.getAttribute('data-app-id'), 'dev.example.notes', 'the side-panel app is shown first');
  const p = await panel.boundingBox();
  const content = await page.getByTestId('place-content').boundingBox();
  assert.ok(!overlaps(p, content), `the panel ${JSON.stringify(p)} covers the page ${JSON.stringify(content)}`);
  const timer = page.locator('[data-testid="app-top-bar-button"][data-app-id="dev.example.timer"]');
  if (viewport.width > 600) {
    await timer.waitFor({ state: 'visible' });
    const b = await timer.boundingBox();
    assert.ok(b.height >= 44 && b.x >= 0 && b.x + b.width <= viewport.width + 0.5, `the Timer button ${JSON.stringify(b)}`);
    await timer.click();
  } else {
    assert.equal(await timer.isVisible(), false, 'on a phone the bar holds no app button');
    await page.getByTestId('office-more').click();
    const row = page.getByTestId('office-more-app-dev.example.timer');
    await row.waitFor({ state: 'visible' });
    assert.equal((await row.textContent()).trim(), 'Open Timer');
    await row.click();
  }
  await page.waitForFunction(() => document.querySelector('[data-testid="app-side-panel"]')?.dataset.appId === 'dev.example.timer', undefined, { timeout: 5000 });
}

async function aDesktopMenuHasNoAppRows({ page, url, viewport }) {
  if (viewport.width <= 600) return;
  await page.goto(url('node-bar-apps'));
  await page.getByTestId('app-side-panel').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByTestId('office-more').click();
  await page.getByRole('menu').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('office-more-app-dev.example.timer').isVisible(), false, 'the bar button is not repeated in the menu on a desktop');
  await page.keyboard.press('Escape');
}

export const TOP_BAR_APP_CHECKS = { aTopBarAppOpensInTheSidePanel, aDesktopMenuHasNoAppRows };
