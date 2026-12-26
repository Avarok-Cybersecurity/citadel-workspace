import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

/**
 * Remove asks first (Cancel focused, Escape cancels, a red "Remove account", a bottom sheet on a
 * phone, an administrator warned), then the row is disabled with a red bar that moves, unless motion
 * is reduced, until the agent answers; then the row is gone and the toast says what happened.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PHONE = 640;

async function axeIsClean(page, what) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target}`);
  assert.deepEqual(serious, [], `${what}: ${serious.join(' | ')}`);
}

const isRed = (rgb) => { const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).map(Number); return r > 120 && r > g * 1.8 && r > b * 1.8; };

async function ask(page, url, server, username) {
  await page.goto(`${url('remove-account')}&server=${server}`);
  await page.getByLabel(`Remove ${username} on stealth.work.avarok.net`).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.waitFor();
  await settled(page);
  return dialog;
}

async function removeAsksFirstAndCancelsOnEscape({ page, url, viewport }) {
  const dialog = await ask(page, url, 'deregistered', 'johndoe');
  assert.match(await dialog.innerText(), /This deletes the account johndoe from stealth\.work\.avarok\.net and from this device\. It can't be undone\./);
  assert.match(await dialog.innerText(), /johndoe administers stealth\.work\.avarok\.net\. If it is the workspace's only owner or admin/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel', 'the focus does not start on Cancel');
  assert.equal(await page.getByTestId('remove-account-files-note').count(), 0, 'a signed-in account is told about files on this device');
  const confirm = page.getByRole('button', { name: 'Remove account' });
  assert.ok(isRed(await confirm.evaluate((b) => getComputedStyle(b).backgroundColor)), 'the confirming button is not red');
  const box = await dialog.boundingBox();
  if (viewport.width < PHONE) {
    assert.ok(Math.abs(box.y + box.height - viewport.height) <= 1, `on a phone the sheet ends at ${Math.round(box.y + box.height)}, not the bottom (${viewport.height})`);
    assert.ok(box.width >= viewport.width - 1, `on a phone the sheet is ${Math.round(box.width)}px of ${viewport.width}`);
  } else {
    assert.ok(box.y > 0 && box.y + box.height < viewport.height, 'on a wide screen the dialog is not centred');
  }
  await axeIsClean(page, 'the confirmation');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.getByTestId('account-row-johndoe').getAttribute('aria-busy'), 'false', 'Escape removed the account');
}

const animationNames = (page) => page.getByTestId('account-removing-fill').evaluate((el) => el.getAnimations().map((x) => x.animationName).join(','));

async function fillOffset(page) {
  return page.getByTestId('account-removing-fill').evaluate((el) => `${getComputedStyle(el).transform}|${getComputedStyle(el).opacity}`);
}

async function aRemovedRowIsDisabledWithARedBarThenGone({ page, url, viewport }) {
  const dialog = await ask(page, url, 'deregistered', 'johndoe');
  await page.getByRole('button', { name: 'Remove account' }).click();
  await dialog.waitFor({ state: 'detached' });
  const row = page.getByTestId('account-row-johndoe');
  await row.locator('[role="progressbar"]').waitFor();
  assert.equal(await row.getAttribute('aria-busy'), 'true');
  assert.equal(await row.getAttribute('inert'), '', 'the row being removed is not inert');
  assert.equal(await row.getByRole('button').count(), 0, 'the row being removed still has actions');
  assert.equal(await row.getByRole('status').innerText(), 'Removing…');
  const fill = page.getByTestId('account-removing-fill');
  assert.ok(isRed(await fill.evaluate((el) => getComputedStyle(el).backgroundColor)), 'the bar is not red');
  const bar = await row.locator('[role="progressbar"]').boundingBox();
  const rowBox = await row.boundingBox();
  assert.ok(bar.x >= rowBox.x && bar.x + bar.width <= rowBox.x + rowBox.width + 0.5, 'the bar overhangs its row');
  assert.ok(rowBox.x + rowBox.width <= viewport.width + 0.5, 'the row runs off the screen');
  // The harness context reduces motion: the bar is still, and red.
  assert.equal(await animationNames(page), '', 'under reduced motion the bar still moves');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await animationNames(page), 'removing-sweep', 'at Full motion the bar does not sweep');
  const a = await fillOffset(page);
  await page.waitForTimeout(350); // two samples of a 1.4s indeterminate animation, apart
  assert.notEqual(await fillOffset(page), a, 'at Full motion the bar does not move');
  await page.evaluate(() => document.documentElement.classList.add('lite-motion'));
  assert.equal(await animationNames(page), 'removing-breathe', 'at Lite motion the bar does not breathe');
  await page.evaluate(() => { document.documentElement.classList.remove('lite-motion'); document.documentElement.classList.add('reduce-motion'); });
  assert.equal(await animationNames(page), '', "with the app's motion off the bar still moves");
  await page.evaluate(() => document.documentElement.classList.remove('reduce-motion'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await axeIsClean(page, 'a row being removed');
  await page.evaluate(() => window.__letTheAgentAnswer());
  await row.waitFor({ state: 'detached' });
  await page.getByText('Account removed', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('account-row-nologik').count(), 1, 'another account went with it');
}

async function theToastSaysTheServerWasNotReached({ page, url }) {
  await ask(page, url, 'unreachable', 'johndoe');
  await page.getByRole('button', { name: 'Remove account' }).click();
  await page.getByTestId('account-row-johndoe').locator('[role="progressbar"]').waitFor();
  await page.evaluate(() => window.__letTheAgentAnswer());
  await page.getByTestId('account-row-johndoe').waitFor({ state: 'detached' });
  await page.getByText("Removed from this device; the server couldn't be reached, so the account may still exist there").waitFor();
}

async function anAccountOnlyTheAgentKnowsIsRemovable({ page, url }) {
  const dialog = await ask(page, url, 'deregistered', 'nologik');
  assert.equal(await page.getByTestId('remove-account-admin-warning').count(), 0, 'an account not seen administering is warned');
  assert.ok(await page.getByTestId('remove-account-files-note').isVisible(), 'a signed-out account is not told about its files');
  await axeIsClean(page, 'the confirmation for a signed-out account');
  await page.getByRole('button', { name: 'Remove account' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.evaluate(() => window.__letTheAgentAnswer());
  await page.getByTestId('account-row-nologik').waitFor({ state: 'detached' });
  await page.getByText(/^Removed from this device; it wasn't signed in here/).waitFor();
}

export const REMOVE_ACCOUNT_CHECKS = { removeAsksFirstAndCancelsOnEscape, aRemovedRowIsDisabledWithARedBarThenGone, theToastSaysTheServerWasNotReached, anAccountOnlyTheAgentKnowsIsRemovable };
