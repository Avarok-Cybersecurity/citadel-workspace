import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { openChat, closeChat } from './checks-chat-ux-open.mjs';

/**
 * An app's side panel in a chat, at 390px and on a desktop: beside the conversation on a desktop,
 * a sheet under it on a phone, and in neither case over the messages or the composer, which stay
 * on screen. Its controls are 44px targets in the view; collapsed it is a 44px strip, and closed
 * it is gone and the conversation takes its room back. axe finds nothing serious in it.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function aSidePanelNeverCoversTheConversation({ page, url, viewport }) {
  try {
    await openChat(page, url, 'chat-ux-side-panel');
    const panel = page.getByTestId('app-side-panel');
    await panel.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await panel.getAttribute('data-app-id'), 'dev.example.notes');
    const p = await panel.boundingBox();
    const composer = await page.getByTestId('chat-composer').boundingBox();
    const content = await page.getByTestId('place-content').boundingBox();
    assert.ok(!overlaps(p, composer), `the panel ${JSON.stringify(p)} covers the composer ${JSON.stringify(composer)}`);
    assert.ok(!overlaps(p, content), `the panel ${JSON.stringify(p)} covers the conversation ${JSON.stringify(content)}`);
    assert.ok(composer.y + composer.height <= viewport.height + 0.5 && composer.y >= 0, 'the composer is on screen');
    assert.ok(p.x >= -0.5 && p.x + p.width <= viewport.width + 0.5 && p.y + p.height <= viewport.height + 0.5, `the panel ${JSON.stringify(p)} leaves the view`);
    assert.ok(viewport.width > 600 ? p.x >= content.x + content.width - 0.5 : p.y >= content.y + content.height - 0.5, 'beside on a desktop, under on a phone');
    for (const id of ['app-side-panel-collapse', 'app-side-panel-close']) {
      const b = await page.getByTestId(id).boundingBox();
      assert.ok(b.height >= 44 && b.width >= 44, `${id} is ${b.width}x${b.height}`);
    }
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="app-side-panel"]').withTags(WCAG).analyze();
    const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), [], 'no serious axe finding');

    await page.getByTestId('app-side-panel-collapse').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="app-side-panel"]')?.dataset.collapsed === 'true', undefined, { timeout: 5000 });
    // The page's motion eases size changes; measure where it settles.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const c = await panel.boundingBox();
    assert.ok((viewport.width > 600 ? c.width : c.height) <= 45, `collapsed, the panel is ${c.width}x${c.height}`);
    await page.getByTestId('app-side-panel-expand').click();
    await page.getByTestId('app-side-panel-close').click();
    await panel.waitFor({ state: 'detached' });
    const after = await page.getByTestId('chat-composer').boundingBox();
    assert.ok(after.width >= viewport.width - 1, `closed, the composer takes the width back (${after.width})`);
  } finally {
    await closeChat(page);
  }
}

export const SIDE_PANEL_CHECKS = { aSidePanelNeverCoversTheConversation };
