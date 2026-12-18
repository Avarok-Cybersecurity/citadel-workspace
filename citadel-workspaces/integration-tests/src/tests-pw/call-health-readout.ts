/**
 * Reading a live call's health readout (CallHealthDialog) the way a person would: open it from
 * the call header, read each direction's frames a second, close it.
 *
 * Rates, not totals: each reading counts the frames since the one before (a second earlier), so
 * a direction that stopped reads 0 within a second, and a non-zero value read AFTER a moment is
 * proof frames moved after it. `data-read-at` on the dialog says when the numbers were read, in
 * the page's clock, which is how "after" is checked rather than assumed.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** The per-direction rows of the readout, by their test id without the `health-` prefix. */
export type HealthRow = 'sent-audio' | 'sent-video' | 'received-audio' | 'received-video' | 'decoded-audio';

export const OUTBOUND: HealthRow[] = ['sent-audio', 'sent-video'];
export const INBOUND: HealthRow[] = ['received-audio', 'received-video', 'decoded-audio'];

/** Now, in the page's own clock, to compare with the dialog's `data-read-at`. */
export async function pageNow(page: Page): Promise<number> {
  return page.evaluate((): number => Date.now());
}

async function openReadout(page: Page): Promise<Locator> {
  const dialog: Locator = page.getByTestId('call-health-dialog');
  await page.getByTestId('call-health-open').first().click();
  await expect(dialog, 'the call health readout did not open').toBeVisible({ timeout: 10_000 });
  return dialog;
}

async function closeReadout(page: Page, dialog: Locator): Promise<void> {
  await page.keyboard.press('Escape');
  // Absence is meaningful here only because the dialog was seen open above.
  await expect(dialog).toHaveCount(0, { timeout: 10_000 });
}

/** "12 a second" is 12; "measuring…" and "not reported" are null. */
function rateOf(text: string): number | null {
  const match: RegExpExecArray | null = /^(\d+) a second$/.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/** What is not yet flowing, as `row=shown` pairs; '' once every row reads above zero after `since`. */
async function notFlowing(dialog: Locator, rows: HealthRow[], since: number): Promise<string> {
  const readAt: number = Number((await dialog.getAttribute('data-read-at')) ?? '0');
  if (readAt <= since) return `no reading after ${since} yet (last at ${readAt})`;
  const stalled: string[] = [];
  for (const row of rows) {
    const shown: string = ((await dialog.getByTestId(`health-${row}`).first().textContent()) ?? '(absent)').trim();
    const rate: number | null = rateOf(shown);
    if (rate === null || rate <= 0) stalled.push(`${row}=${shown}`);
  }
  return stalled.join(', ');
}

/**
 * Every row in `rows` reads above zero in a reading taken after `since` (page clock), within
 * `timeout`. The failure message names each row that never moved and what it showed.
 */
export async function expectHealthFlowing(page: Page, rows: HealthRow[], since: number, timeout: number, who: string): Promise<void> {
  const dialog: Locator = await openReadout(page);
  try {
    await expect
      .poll(() => notFlowing(dialog, rows, since), { timeout, message: `${who}: these directions never carried frames` })
      .toBe('');
  } finally {
    await closeReadout(page, dialog);
  }
}

/** The readout's word on which tab carries this call's frames to the agent. */
export async function carrierOf(page: Page): Promise<string> {
  const dialog: Locator = await openReadout(page);
  try {
    const row: Locator = dialog.getByTestId('health-carrier');
    await expect(row).toBeVisible({ timeout: 10_000 });
    return ((await row.textContent()) ?? '').trim();
  } finally {
    await closeReadout(page, dialog);
  }
}
