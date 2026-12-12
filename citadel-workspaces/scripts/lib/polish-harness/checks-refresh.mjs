import { strict as assert } from 'node:assert';

/**
 * A same-session refresh of the workspace's data keeps what is open: a dialog with half-typed text
 * and a running app (scenario `refresh-keeps-workspace`, the real WorkspaceLoader). The loader used
 * to swap the whole shell for its spinner on every such read, closing both (workspace-loader-state.ts
 * `stillLoading`). The same elements must be there after it, not fresh copies.
 */
async function aRefreshKeepsTheDialogAndTheApp({ page, url }) {
  await page.goto(url('refresh-keeps-workspace'));
  await page.getByRole('tab', { name: 'Calendar' }).click();
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible' });
  const input = page.getByTestId('refresh-dialog-input');
  await input.fill('Quarterly review');
  await page.evaluate(() => {
    window.__marked = { dialog: document.querySelector('[data-testid="refresh-dialog"]'), app: document.querySelector('[data-testid="calendar-tab"]') };
  });
  await page.evaluate(() => window.__refresh());
  const kept = await page.evaluate(() => ({
    dialog: window.__marked.dialog.isConnected && document.querySelector('[data-testid="refresh-dialog"]') === window.__marked.dialog,
    app: window.__marked.app.isConnected && document.querySelector('[data-testid="calendar-tab"]') === window.__marked.app,
  }));
  assert.deepEqual(kept, { dialog: true, app: true }, 'the refresh replaced what was open');
  assert.equal(await input.inputValue(), 'Quarterly review', 'the half-typed text was lost');
}

export const REFRESH_CHECKS = { aRefreshKeepsTheDialogAndTheApp };
