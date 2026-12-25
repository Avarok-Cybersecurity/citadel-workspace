import { strict as assert } from 'node:assert';
import { axe, fits, grid, open } from './checks-recovery.mjs';

/** A reload during a recovery: the form it leaves asks for the phrase alone, and this browser finds the recovery again only once no window shows it. */
async function theInterruptedRecoveryFormFits({ page, url, viewport }) {
  await open(page, url, 'recover-account-interrupted', 'recover-account');
  await page.getByText('Reloading closed your view of this recovery.').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#recover-device').count(), 0, 'a recovery already under way asks for the device again');
  await fits(page, viewport, ['recover-submit']);
  await grid(page, viewport, 'recover-phrase-word', null);
  await axe(page);
}

/** What the browser itself has to do for that: a second window hears nothing while the first shows the recovery; a tab that is gone leaves it. */
async function aRecoveryIsFoundOnlyOnceItsTabIsGone({ page, url }) {
  const state = (p, text) => p.getByTestId('resume-state').filter({ hasText: text }).waitFor({ state: 'visible' });
  const first = await page.context().newPage();
  try {
    await first.goto(url('recovery-resume'));
    await first.getByRole('button', { name: 'Recover' }).click();
    await state(first, 'console');
    await first.waitForFunction(async () => (await navigator.locks.query()).held.some((l) => l.name === 'recovery:open'));
    await page.goto(url('recovery-resume'));
    await new Promise((r) => { setTimeout(r, 500); });
    await state(page, 'sign-in');
    await first.reload();
    await state(first, 'interrupted');
  } finally {
    await first.close();
  }
  await page.reload();
  await state(page, 'interrupted');
  await page.getByRole('button', { name: 'Leave' }).click();
  await state(page, 'sign-in');
  // Chromium drops a delete still being written when the page goes at once.
  await page.waitForFunction(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('citadel-workspace');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const note = open.result.transaction('keyValue').objectStore('keyValue').get('recovery:open');
      note.onsuccess = () => { open.result.close(); resolve(note.result === undefined); };
      note.onerror = () => reject(note.error);
    };
  }));
  await page.reload();
  await new Promise((r) => { setTimeout(r, 500); });
  await state(page, 'sign-in');
}

export const RECOVERY_RELOAD_CHECKS = { theInterruptedRecoveryFormFits, aRecoveryIsFoundOnlyOnceItsTabIsGone };
